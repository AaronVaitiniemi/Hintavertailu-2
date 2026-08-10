document.addEventListener("DOMContentLoaded", () => {
  startComparison();
});

function formatPrice(value, currency) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return `${value ?? "-"} ${currency || "EUR"}`;
  }

  const formatted = new Intl.NumberFormat("fi-FI", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(numericValue);

  return `${formatted} ${currency || "EUR"}`;
}

function startComparison() {
  const status = document.getElementById("status");
  const results = document.getElementById("results");

  status.textContent = "Haetaan hintoja...";
  results.innerHTML = "";

  chrome.runtime.sendMessage({ type: "COMPARE_CURRENT_TAB" }, (response) => {
    if (!response) {
      showError("Laajennus ei vastannut");
      return;
    }

    if (!response.success) {
      showError(response.error || "Tuntematon virhe");
      return;
    }

    renderResults(response.data);
  });
}

function renderResults(data) {
  const status = document.getElementById("status");
  const results = document.getElementById("results");
  const matches = data.matches || [];

  if (matches.length === 0) {
    status.textContent = "Hintavertailua ei löytynyt";
    results.innerHTML = `<div class="empty">${buildEmptyMessage(data.hintaSearch)}</div>`;
    return;
  }

  status.innerHTML = `
    <span class="deal-icon">$</span>
    Hintavertailu löytyi
  `;

  results.innerHTML = matches.map(renderMatchCard).join("");

  document.querySelectorAll(".clickable-offer").forEach((card) => {
    card.addEventListener("click", () => {
      const index = Number(card.dataset.index);
      openOffer(matches[index]);
    });
  });

  document.querySelectorAll(".visit-btn").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const index = Number(button.dataset.index);
      openOffer(matches[index]);
    });
  });
}

function renderMatchCard(match, index) {
  const logoUrl = "https://www.google.com/s2/favicons?domain=hinta.fi&sz=64";
  const storeName = escapeHtml(match.displayStore || "Hinta.fi");
  const priceText = match.price === null || match.price === undefined
    ? "Avaa vertailu"
    : `Halvin hinta ${formatPrice(match.price, match.currency)}`;

  return `
    <div class="result-card clickable-offer" data-index="${index}">
      <div class="offer-inner">
        <div class="result-left">
          <img class="store-logo" src="${logoUrl}" alt="${storeName}">
        </div>

        <div class="result-center">
          <div class="product-title">${escapeHtml(match.title)}</div>
          <div class="store-name">${storeName}</div>
          <div class="price">${priceText}</div>
        </div>

        <div class="result-right">
          <button class="visit-btn" data-index="${index}" title="Avaa Hinta.fi hintavertailu">
            -&gt;
          </button>
        </div>
      </div>
    </div>
  `;
}

function openOffer(match) {
  const url = match?.hintaProductUrl || match?.url;

  if (!url) {
    showError("Vertailulinkkiä ei löytynyt");
    return;
  }

  chrome.tabs.create({ url });
}

function showError(message) {
  const status = document.getElementById("status");

  status.innerHTML = `
    <span class="error">${escapeHtml(message)}</span>
  `;
}

function buildEmptyMessage(hintaSearch) {
  if (hintaSearch?.status === "partial-failure") {
    return "Haku epäonnistui osittain. Kokeile hetken päästä uudelleen.";
  }

  if (hintaSearch?.status === "skipped") {
    return "Nykyiseltä tuotesivulta ei saatu tehtyä hakua.";
  }

  return "Hintavertailua ei löytynyt tälle tuotteelle.";
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
