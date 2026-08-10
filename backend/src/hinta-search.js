const cheerio = require("cheerio");

const HINTA_BASE_URL = "https://hinta.fi";
const DEFAULT_TIMEOUT_MS = 12000;

async function searchHintaOffers(query, options = {}) {
  const timeoutMs = toPositiveInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const searches = buildHintaSearchQueries(query);
  const diagnostic = {
    source: "hinta.fi",
    status: "searched",
    searchPagesChecked: 0,
    productPagesChecked: 0,
    productUrl: "",
    offersFound: 0,
    failures: [],
  };

  if (!searches.length) {
    diagnostic.status = "skipped";
    diagnostic.failures.push("No search query available");
    return { offers: [], diagnostic };
  }

  for (const search of searches) {
    try {
      diagnostic.searchPagesChecked += 1;
      const product = await findBestProduct(search, query, timeoutMs);
      if (!product) {
        continue;
      }

      diagnostic.productUrl = product.url;
      let summary = {};
      try {
        summary = await scrapeHintaProductSummary(product.url, timeoutMs);
        diagnostic.productPagesChecked += 1;
      } catch (error) {
        diagnostic.failures.push(`${product.url}: ${error.message}`);
      }

      diagnostic.offersFound = 1;
      return { offers: [buildHintaComparisonMatch(product, query, summary)], diagnostic };
    } catch (error) {
      diagnostic.failures.push(`${search.value}: ${error.message}`);
    }
  }

  if (diagnostic.failures.length) {
    diagnostic.status = "partial-failure";
  }

  return { offers: [], diagnostic };
}

async function findBestProduct(search, query, timeoutMs) {
  const html = await fetchText(
    `${HINTA_BASE_URL}/haku?q=${encodeURIComponent(search.value)}`,
    timeoutMs
  );
  const candidates = parseSearchResults(html);

  if (!candidates.length) {
    return "";
  }

  if (search.type === "identifier") {
    return candidates[0];
  }

  return candidates
    .map((candidate) => ({
      ...candidate,
      score: scoreProductCandidate(candidate, query),
    }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)[0] || null;
}

function parseSearchResults(html) {
  const $ = cheerio.load(html);
  const candidates = [];
  const seen = new Set();

  $("tr").each((index, row) => {
    const link = $(row)
      .find("a[href]")
      .toArray()
      .map((element) => $(element).attr("href"))
      .find((href) => /^\/\d+\//.test(href || "") && !/\/(?:tuotetiedot|historia)(?:$|[/?#])/.test(href));

    if (!link) {
      return;
    }

    const url = normalizeHintaUrl(link);
    if (!url || seen.has(url)) {
      return;
    }

    seen.add(url);
    candidates.push({
      index,
      url,
      title:
        cleanText($(row).find(".hv--name").first().text()) ||
        cleanText($(row).find(".hv-prt_product-a").first().text()) ||
        cleanText($(row).text()),
    });
  });

  return candidates;
}

async function scrapeHintaProductSummary(productUrl, timeoutMs) {
  const html = await fetchText(productUrl, timeoutMs);
  const $ = cheerio.load(html);

  const summary = {
    title: cleanText($("h1").first().text()),
    lowestPrice: null,
    lowestDeliveredPrice: null,
  };

  $(".hv-prh-box").each((_, box) => {
    const label = cleanText($(box).find(".hv-prh-box-h").first().text()).toLowerCase();
    const price = parseMoney($(box).find(".hv-prh_price").first().text());

    if (price === null) {
      return;
    }

    if (label === "halvin hinta") {
      summary.lowestPrice = price;
    }

    if (label === "halvin toimitettuna") {
      summary.lowestDeliveredPrice = price;
    }
  });

  return summary;
}

function buildHintaComparisonMatch(product, query, summary = {}) {
  const price = summary.lowestPrice ?? null;
  const total = summary.lowestDeliveredPrice ?? price;

  return {
    id: null,
    store: "hinta.fi",
    displayStore: "Hinta.fi",
    title: `Hintavertailu: ${summary.title || product.title || query.title}`,
    price,
    shipping: null,
    total,
    currency: query.currency || "EUR",
    url: product.url,
    fetched_at: new Date().toISOString(),
    matchScore: product.score || 100,
    matchReason: price === null
      ? "Hinta.fi comparison page"
      : "Hinta.fi cheapest price",
    source: "hinta.fi",
    hintaProductUrl: product.url,
    hintaShopUrl: "",
  };
}

function buildHintaSearchQueries(query) {
  const identifiers = [query.ean, query.mpn]
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  const title = String(query.title || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 8)
    .join(" ");

  const searches = [
    ...identifiers.map((value) => ({ type: "identifier", value })),
    { type: "title", value: title },
  ].filter((entry) => entry.value);

  const seen = new Set();
  return searches.filter((entry) => {
    const key = entry.value.toLowerCase();
    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

function scoreProductCandidate(candidate, query) {
  const candidateTokens = tokenize(candidate.title);
  const queryTokens = tokenize(query.title);
  if (!candidateTokens.length || !queryTokens.length) {
    return 0;
  }

  let score = 0;
  for (const token of queryTokens) {
    if (candidateTokens.includes(token)) {
      score += isImportantToken(token) ? 4 : 2;
    }
  }

  score += scoreUnwantedProductTypes(candidateTokens, queryTokens);

  const queryModels = queryTokens.filter(isImportantToken);
  const candidateModels = candidateTokens.filter(isImportantToken);
  if (queryModels.length && candidateModels.length) {
    const hasConflict = queryModels
      .filter(isProductFamilyToken)
      .some((token) => !candidateModels.includes(token));
    if (hasConflict) {
      score -= 12;
    }
  }

  score += scoreModelModifiers(candidateTokens, queryTokens);

  return score;
}

function tokenize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\+/g, " plus ")
    .replace(/\b(\d+)\s+([a-z]+)\b/g, "$1$2")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .filter((token) => !["the", "and", "with", "for"].includes(token));
}

function isImportantToken(token) {
  return /\d/.test(token) || /^(?:plus|ultra|pro|max|mini|ii|iii|iv|v|vi|vii|viii|ix|x)$/i.test(token);
}

function isProductFamilyToken(token) {
  if (token === "5g" || /^\d+(?:gb|tb|mb)$/.test(token)) {
    return false;
  }

  return /[a-z]/.test(token) && (/\d/.test(token) || isModelModifier(token));
}

function scoreModelModifiers(candidateTokens, queryTokens) {
  let score = 0;
  const candidateModifiers = candidateTokens.filter(isModelModifier);
  const queryModifiers = queryTokens.filter(isModelModifier);

  for (const modifier of queryModifiers) {
    if (!candidateModifiers.includes(modifier)) {
      score -= 20;
    }
  }

  for (const modifier of candidateModifiers) {
    if (!queryModifiers.includes(modifier)) {
      score -= 8;
    }
  }

  return score;
}

function scoreUnwantedProductTypes(candidateTokens, queryTokens) {
  let score = 0;
  const unwantedGroups = [
    ["case", "cover", "kuori", "suojakuori", "panzerglass", "screen", "protector", "lasi"],
    ["preowned", "refurbished", "kunnostettu", "kaytetty"],
  ];

  for (const group of unwantedGroups) {
    const candidateHasGroup = group.some((token) => candidateTokens.includes(token));
    const queryHasGroup = group.some((token) => queryTokens.includes(token));

    if (candidateHasGroup && !queryHasGroup) {
      score -= 18;
    }
  }

  return score;
}

function isModelModifier(token) {
  return /^(?:plus|ultra|pro|max|mini)$/i.test(token);
}

function normalizeHintaUrl(value) {
  try {
    const parsed = new URL(value, HINTA_BASE_URL);
    parsed.hash = "";
    return parsed.toString();
  } catch (error) {
    return "";
  }
}

function parseMoney(value) {
  const text = cleanText(value);
  const match = text.match(/(?:\d{1,3}(?:[\s.]\d{3})+|\d+)(?:,\d{1,2})?/);
  if (!match) {
    return null;
  }

  const parsed = Number.parseFloat(match[0].replace(/\s/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

async function fetchText(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": "Mozilla/5.0 PriceCompareSchoolProjectBot/1.0",
        accept: "text/html,application/xhtml+xml",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Request failed: ${response.status} ${response.statusText}`);
    }

    return response.text();
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function toPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = {
  searchHintaOffers,
};
