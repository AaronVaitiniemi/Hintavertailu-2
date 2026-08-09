const express = require("express");
const cors = require("cors");
const { searchHintaOffers } = require("./hinta-search");

const app = express();
const PORT = Number.parseInt(process.env.PORT || "3000", 10);

app.use(cors());
app.use(express.json());

function firstValue(value) {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

function normalizeInputString(value) {
  return String(firstValue(value)).trim();
}

function normalizeInputSku(value) {
  const normalized = normalizeInputString(value);

  if (/^\d+$/.test(normalized)) {
    return "";
  }

  return normalized;
}

function normalizeInputPrice(value) {
  const normalized = firstValue(value);

  if (normalized === null || normalized === undefined || normalized === "") {
    return null;
  }

  const parsed = Number.parseFloat(String(normalized).replace(",", "."));
  return Number.isNaN(parsed) ? null : parsed;
}

function buildQuery(body = {}) {
  const {
    title = "",
    price = null,
    currency = "",
    store = "",
    brand = "",
    model = "",
    sku = "",
    ean = "",
    mpn = "",
    url = "",
  } = body;

  return {
    title: normalizeInputString(title),
    price: normalizeInputPrice(price),
    currency: normalizeInputString(currency),
    store: normalizeInputString(store),
    brand: normalizeInputString(brand),
    model: normalizeInputString(model),
    sku: normalizeInputSku(sku),
    ean: normalizeInputString(ean),
    mpn: normalizeInputString(mpn),
    url: normalizeInputString(url),
  };
}

app.get("/", (req, res) => {
  res.json({ ok: true, message: "Hinta.fi compare backend is running" });
});

app.post("/compare", async (req, res) => {
  console.log("COMPARE BODY:", req.body);

  try {
    const query = buildQuery(req.body || {});
    const hintaSearch = await searchHintaOffers(query);
    const matches = hintaSearch.offers;

    res.json({
      queryProduct: {
        title: query.title,
        store: query.store,
        price: query.price,
        currency: query.currency,
      },
      matches: matches.map((match) => ({
        id: match.id,
        store: match.store,
        displayStore: match.displayStore || match.store,
        title: match.title,
        price: match.price,
        shipping: match.shipping,
        total: match.total,
        currency: match.currency,
        url: match.url,
        fetchedAt: match.fetched_at,
        matchScore: match.matchScore,
        matchReason: match.matchReason,
        source: "hinta.fi",
        hintaProductUrl: match.hintaProductUrl,
        hintaShopUrl: match.hintaShopUrl,
      })),
      hintaSearch: hintaSearch.diagnostic,
    });
  } catch (error) {
    console.error("/compare failed:", error);
    res.status(500).json({
      error: "Failed to search Hinta.fi",
    });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
