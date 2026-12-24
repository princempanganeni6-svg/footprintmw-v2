import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// FootprintMW WhatsApp number (265 + number without leading 0)
const WHATSAPP_NUMBER = "265996337374";

// Supabase configuration (lgvwlqxqamihtfaxvbkm)
const SUPABASE_URL = "https://lgvwlqxqamihtfaxvbkm.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_JLb2qngqCXO1gVxKfSK7Mg_ulwTYA0K";
const BUCKET_NAME = "sneaker-images";
const ORDER_STORAGE_KEY = "footprintmw_product_order";
const SALE_STORAGE_KEY = "footprintmw_product_sales";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const PAYMENT_METHODS = {
  "Airtel Money": {
    title: "Airtel Money (Shared After Stock Check)",
    rows: [
      { label: "Number", value: "0996337374" },
      { label: "Account Name", value: "Prince Mpanganeni" }
    ],
    copyText: "Airtel Money: 0996337374 (Prince Mpanganeni)"
  },
  "TNM Mpamba": {
    title: "TNM Mpamba (Shared After Stock Check)",
    rows: [
      { label: "Number", value: "0882818666" },
      { label: "Account Name", value: "Prince Mpanganeni" }
    ],
    copyText: "TNM Mpamba: 0882818666 (Prince Mpanganeni)"
  },
  "Bank Transfer": {
    title: "Bank Transfer (Shared After Stock Check)",
    rows: [
      { label: "Bank", value: "National Bank of Malawi" },
      { label: "Account Name", value: "Prince Mpanganeni" },
      { label: "Account Number", value: "1009458235" }
    ],
    copyText: "National Bank of Malawi | Account No: 1009458235 (Prince Mpanganeni)"
  }
};

const DEFAULT_PRODUCTS = [
  {
    id: "default-af1",
    name: "Air Force 1 Low",
    price: 65000,
    salePercent: 0,
    category: "Sneakers",
    sizes: ["40", "41", "42", "43", "44"],
    image: "https://via.placeholder.com/500x500/eef0f3/111827?text=Upload+Image+in+Admin",
    isDefault: true
  }
];

let products = [...DEFAULT_PRODUCTS];
let cart = JSON.parse(localStorage.getItem("footprintmw_cart")) || [];
let currentCategory = "All";
let searchQuery = "";
let selectedImageFile = null;
let currentSession = null;
let hasLoadedRealCatalog = false;

// Edit mode state
let editingProductId = null;
let editingStoragePath = null;
let editingImageUrl = null;

// Drag-sort state
let draggedProductId = null;

// Realtime sync state
let realtimeRefreshTimer = null;
let isLoadingProducts = false;
let pendingCatalogReload = false;

const $ = (id) => document.getElementById(id);

const productGrid = $("productGrid");
const adminProductList = $("adminProductList");
const cartItemsEl = $("cartItems");
const cartNoticeEl = $("cartNotice");
const cartCountEl = $("cartCount");
const cartTotalEl = $("cartTotal");
const checkoutTotalEl = $("checkoutTotal");

const adminModal = $("adminModal");
const adminAuthSection = $("adminAuthSection");
const adminDashboardSection = $("adminDashboardSection");
const adminUserLabel = $("adminUserLabel");
const cartDrawer = $("cartDrawer");
const checkoutModal = $("checkoutModal");
const imagePreview = $("imagePreview");
const toastEl = $("toast");

const payMethodSelect = $("payMethod");
const paymentTitleEl = $("paymentMethodTitle");
const paymentRowsEl = $("paymentDetailsRows");
const copyPaymentBtn = $("copyPaymentBtn");

// Helpers
function formatMWK(amount) {
  return `MK ${Number(amount || 0).toLocaleString()}`;
}

function generateOrderCode() {
  const stamp = Date.now().toString(36).toUpperCase().slice(-4);
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `FP-${stamp}${rand}`;
}

function parseSalePercent(raw) {
  if (raw === null || raw === undefined || raw === "") return 0;
  const cleaned = String(raw).replace("%", "").trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(99, Math.round(num * 100) / 100);
}

function formatSaleLabel(salePercent) {
  const pct = Number(salePercent || 0);
  if (pct <= 0) return "";
  const displayPct = Number.isInteger(pct) ? pct : pct.toFixed(1).replace(/\.0$/, "");
  return `ON ${displayPct}% SALE`;
}

function getEffectivePrice(price, salePercent) {
  const base = Number(price || 0);
  const pct = parseSalePercent(salePercent);
  if (pct <= 0) return base;
  return Math.max(0, Math.round(base * (1 - pct / 100)));
}

// Always resolve cart item pricing against the live catalog so ended sales never linger
function getCartItemPricing(item) {
  const live = products.find((p) => String(p.id) === String(item.id));
  const qty = Math.max(1, Number(item.qty || 1));

  if (!live) {
    return {
      name: item.name || "Unavailable shoe",
      image: item.image || DEFAULT_PRODUCTS[0].image,
      sizes: null,
      price: 0,
      basePrice: 0,
      salePercent: 0,
      lineTotal: 0,
      isMissing: true
    };
  }

  const salePercent = parseSalePercent(live.salePercent);
  const unitPrice = getEffectivePrice(live.price, salePercent);

  return {
    name: live.name,
    image: live.image,
    sizes: live.sizes,
    price: unitPrice,
    basePrice: Number(live.price || 0),
    salePercent,
    lineTotal: unitPrice * qty,
    isMissing: false
  };
}

function hasUnavailableCartItems() {
  return cart.some((item) => getCartItemPricing(item).isMissing);
}

function getSavedSalesMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(SALE_STORAGE_KEY));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function setSavedSalePercent(productId, salePercent) {
  const map = getSavedSalesMap();
  const pct = parseSalePercent(salePercent);
  if (pct > 0) {
    map[String(productId)] = pct;
  } else {
    delete map[String(productId)];
  }
  try {
    localStorage.setItem(SALE_STORAGE_KEY, JSON.stringify(map));
  } catch (err) {
    console.error("Sale save error:", err);
  }
}

function getCartTotal() {
  return cart.reduce((sum, item) => sum + getCartItemPricing(item).lineTotal, 0);
}

function showToast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toastEl.classList.add("hidden"), 3000);
}

function logActivity(eventType, itemName = null) {
  supabase
    .from("activity_logs")
    .insert([{ event_type: eventType, item_name: itemName }])
    .then(({ error }) => {
      if (error) console.warn("Activity log skipped:", error);
    })
    .catch((err) => {
      console.warn("Activity log skipped:", err);
    });
}

function saveCart() {
  try {
    const slimCart = cart.map(({ id, size, qty, name, image, price }) => ({
      id,
      size,
      qty,
      name,
      image,
      price
    }));
    localStorage.setItem("footprintmw_cart", JSON.stringify(slimCart));
  } catch (err) {
    console.error("Cart save error:", err);
  }
}

function getSavedOrder() {
  try {
    const raw = JSON.parse(localStorage.getItem(ORDER_STORAGE_KEY));
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return [];
  }
}

function saveOrderFromProducts() {
  const ids = products.filter((p) => !p.isDefault).map((p) => String(p.id));
  try {
    localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(ids));
  } catch (err) {
    console.error("Order save error:", err);
  }
}

function applySavedOrder(rows) {
  const hasDbOrder = rows.some((r) => typeof r.sort_order === "number");
  if (hasDbOrder) {
    return [...rows].sort(
      (a, b) => (a.sort_order ?? 999999) - (b.sort_order ?? 999999)
    );
  }

  const savedIds = getSavedOrder();
  return [...rows].sort((a, b) => {
    const idxA = savedIds.indexOf(String(a.id));
    const idxB = savedIds.indexOf(String(b.id));
    if (idxA === -1 && idxB === -1) return 0;
    if (idxA === -1) return 1;
    if (idxB === -1) return -1;
    return idxA - idxB;
  });
}

async function persistSortOrderToSupabase(orderedIds) {
  for (let i = 0; i < orderedIds.length; i++) {
    const { error } = await supabase
      .from("sneakers")
      .update({ sort_order: i })
      .eq("id", orderedIds[i]);
    if (error) {
      console.error("Sort order update failed:", error);
      showToast("Order saved on this device only (check Supabase RLS).");
      break;
    }
  }
}

function parseSizes(rawSizes) {
  if (Array.isArray(rawSizes)) return rawSizes.filter(Boolean);
  if (typeof rawSizes === "string") {
    const parsed = rawSizes.split(",").map((s) => s.trim()).filter(Boolean);
    return parsed.length ? parsed : ["40", "41", "42", "43", "44"];
  }
  return ["40", "41", "42", "43", "44"];
}

function extractStoragePath(publicUrl) {
  const marker = `/storage/v1/object/public/${BUCKET_NAME}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(publicUrl.slice(idx + marker.length).split("?")[0]);
}

function normalizeRow(row) {
  const hasDbSaleCol = Object.prototype.hasOwnProperty.call(row, "sale_percent");
  const dbSale = parseSalePercent(row.sale_percent);
  let salePercent = dbSale;

  if (!hasDbSaleCol) {
    const salesMap = getSavedSalesMap();
    salePercent = parseSalePercent(salesMap[String(row.id)]);
  } else {
    setSavedSalePercent(row.id, dbSale);
  }

  return {
    id: row.id,
    name: row.name,
    price: Number(row.price_mwk ?? row.price ?? 0),
    salePercent,
    category: row.category || row.brand || "Sneakers",
    sizes: parseSizes(row.sizes),
    image: row.image_url || DEFAULT_PRODUCTS[0].image,
    storagePath: row.image_url ? extractStoragePath(row.image_url) : null,
    isDefault: false
  };
}

function renderPaymentDetails() {
  const method = payMethodSelect?.value || "Airtel Money";
  const info = PAYMENT_METHODS[method] || PAYMENT_METHODS["Airtel Money"];

  if (paymentTitleEl) paymentTitleEl.textContent = info.title;
  if (paymentRowsEl) {
    paymentRowsEl.innerHTML = info.rows
      .map(
        (row) => `
          <div class="payment-row">
            <span>${row.label}</span>
            <strong>${row.value}</strong>
          </div>
        `
      )
      .join("");
  }
}

function resetProductForm() {
  const form = $("productForm");
  if (!form) return;

  form.reset();
  if ($("prodSale")) $("prodSale").value = "";
  editingProductId = null;
  editingStoragePath = null;
  editingImageUrl = null;
  selectedImageFile = null;

  if ($("prodImage")) $("prodImage").required = true;
  if (imagePreview) {
    imagePreview.src = "";
    imagePreview.classList.add("hidden");
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.textContent = "Add Shoe to Store";
  $("cancelEditBtn")?.classList.add("hidden");
}

window.startEditProduct = async function(productId) {
  if (!(await ensureAdminSession())) return;

  const target = products.find((p) => String(p.id) === String(productId));
  if (!target || target.isDefault) return;

  editingProductId = target.id;
  editingStoragePath = target.storagePath || null;
  editingImageUrl = target.image || null;
  selectedImageFile = null;

  $("prodName").value = target.name;
  $("prodPrice").value = target.price;
  if ($("prodSale")) {
    $("prodSale").value = target.salePercent > 0 ? `${target.salePercent}%` : "";
  }
  $("prodCategory").value = target.category;
  $("prodSizes").value = target.sizes.join(", ");

  if ($("prodImage")) {
    $("prodImage").value = "";
    $("prodImage").required = false;
  }

  if (imagePreview && target.image) {
    imagePreview.src = target.image;
    imagePreview.classList.remove("hidden");
  }

  const submitBtn = $("productForm")?.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.textContent = "Update Shoe";
  $("cancelEditBtn")?.classList.remove("hidden");

  $("productForm")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
};

// Auth UI sync
function syncAdminAuthUI(session) {
  currentSession = session || null;
  const isAuthed = Boolean(currentSession?.user);

  adminAuthSection?.classList.toggle("hidden", isAuthed);
  adminDashboardSection?.classList.toggle("hidden", !isAuthed);

  if (adminUserLabel) {
    adminUserLabel.textContent = isAuthed
      ? `Signed in: ${currentSession.user.email}`
      : "Signed out";
  }

  if (isAuthed) {
    renderAdminList();
  } else {
    resetProductForm();
  }
}

async function ensureAdminSession() {
  const { data } = await supabase.auth.getSession();
  const session = data?.session || null;
  syncAdminAuthUI(session);
  if (!session?.user) {
    showToast("Sign in as admin first.");
    return false;
  }
  return true;
}

// Load products from Supabase
async function loadProducts() {
  if (isLoadingProducts) {
    pendingCatalogReload = true;
    return;
  }
  isLoadingProducts = true;

  try {
    const { data, error } = await supabase
      .from("sneakers")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Supabase load error:", error);
      showToast("Could not load inventory from Supabase.");
      products = [...DEFAULT_PRODUCTS];
    } else if (data && data.length > 0) {
      products = applySavedOrder(data).map(normalizeRow);
      hasLoadedRealCatalog = true;
      saveOrderFromProducts();
    } else {
      products = [...DEFAULT_PRODUCTS];
      hasLoadedRealCatalog = true;
    }

    renderProducts();
    renderAdminList();
    renderCart();
  } finally {
    isLoadingProducts = false;
    if (pendingCatalogReload) {
      pendingCatalogReload = false;
      loadProducts();
    }
  }
}

function scheduleLiveCatalogSync() {
  clearTimeout(realtimeRefreshTimer);
  realtimeRefreshTimer = setTimeout(() => {
    loadProducts();
  }, 350);
}

// Render Storefront
function renderProducts() {
  if (!productGrid) return;

  const filtered = products.filter((p) => {
    const matchesCat = currentCategory === "All" || p.category === currentCategory;
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      p.sizes.some((s) => s.toLowerCase().includes(q));
    return matchesCat && matchesSearch;
  });

  if (filtered.length === 0) {
    productGrid.innerHTML = `<p style="color:var(--muted);">No shoes found. Try another filter or add items via + Admin.</p>`;
    return;
  }

  productGrid.innerHTML = filtered.map((p) => {
    const onSale = p.salePercent > 0;
    const finalPrice = getEffectivePrice(p.price, p.salePercent);
    const saleBadge = onSale
      ? `<span class="badge-sale">${formatSaleLabel(p.salePercent)}</span>`
      : "";
    const priceHtml = onSale
      ? `<span class="price-stack"><span class="card-price-old">${formatMWK(p.price)}</span><span class="card-price">${formatMWK(finalPrice)}</span></span>`
      : `<div class="card-price">${formatMWK(p.price)}</div>`;

    return `
      <div class="card">
        <div class="card-image-box">
          <span class="badge-new">NEW</span>
          ${saleBadge}
          <img src="${p.image}" alt="${p.name}" />
          <button class="card-hover-cta" onclick="addToCart('${p.id}')">Add to Cart</button>
        </div>
        <div class="card-row">
          <div class="card-title">${p.name}</div>
          ${priceHtml}
        </div>
        <div class="card-meta">
          <span class="card-category">${p.category}</span>
          <select class="size-select" id="size-${p.id}">
            ${p.sizes.map((s) => `<option value="${s}">Size ${s}</option>`).join("")}
          </select>
        </div>
      </div>
    `;
  }).join("");
}

window.filterBy = function(category) {
  currentCategory = category;
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.category === category);
  });
  renderProducts();
};

// Render Admin List + Drag-and-Drop Reordering
function renderAdminList() {
  if (!adminProductList) return;
  if (!currentSession?.user) {
    adminProductList.innerHTML = "";
    return;
  }

  const realProducts = products.filter((p) => !p.isDefault);

  if (realProducts.length === 0) {
    adminProductList.innerHTML = `<p style="color:var(--muted);">No shoes saved in Supabase yet.</p>`;
    return;
  }

  adminProductList.innerHTML = realProducts.map((p) => {
    const onSale = p.salePercent > 0;
    const finalPrice = getEffectivePrice(p.price, p.salePercent);
    const priceSummary = onSale
      ? `<s>${formatMWK(p.price)}</s> <strong>${formatMWK(finalPrice)}</strong> (${formatSaleLabel(p.salePercent)})`
      : formatMWK(p.price);

    return `
      <div class="admin-item" draggable="true" data-id="${p.id}">
        <div class="admin-item-info">
          <button type="button" class="drag-handle" title="Drag to reorder" aria-label="Drag to reorder">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <line x1="4" y1="9" x2="20" y2="9"></line>
              <line x1="4" y1="15" x2="20" y2="15"></line>
            </svg>
          </button>
          <img src="${p.image}" alt="${p.name}" />
          <div>
            <strong>${p.name}</strong><br />
            <small style="color:var(--muted);">${priceSummary} • ${p.category} • Sizes: ${p.sizes.join(", ")}</small>
          </div>
        </div>
        <div class="admin-item-actions">
          <button type="button" class="btn-secondary btn-sm" onclick="startEditProduct('${p.id}')">Edit</button>
          <button type="button" class="btn-danger" onclick="deleteProduct('${p.id}')">Delete</button>
        </div>
      </div>
    `;
  }).join("");

  bindAdminDragSort();
}

function bindAdminDragSort() {
  if (!adminProductList) return;

  const clearIndicators = () => {
    adminProductList.querySelectorAll(".admin-item").forEach((el) => {
      el.classList.remove("dragging", "drag-over");
    });
  };

  adminProductList.querySelectorAll(".admin-item").forEach((item) => {
    item.addEventListener("dragstart", (e) => {
      draggedProductId = item.dataset.id;
      item.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggedProductId);
      }
    });

    item.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (item.dataset.id !== draggedProductId) {
        item.classList.add("drag-over");
      }
    });

    item.addEventListener("dragleave", () => {
      item.classList.remove("drag-over");
    });

    item.addEventListener("drop", async (e) => {
      e.preventDefault();
      const targetId = item.dataset.id;
      const sourceId = draggedProductId || e.dataTransfer?.getData("text/plain");
      clearIndicators();
      draggedProductId = null;

      if (!sourceId || !targetId || sourceId === targetId) return;

      const realProducts = products.filter((p) => !p.isDefault);
      const fromIdx = realProducts.findIndex((p) => String(p.id) === String(sourceId));
      const toIdx = realProducts.findIndex((p) => String(p.id) === String(targetId));
      if (fromIdx === -1 || toIdx === -1) return;

      const [moved] = realProducts.splice(fromIdx, 1);
      realProducts.splice(toIdx, 0, moved);

      const defaults = products.filter((p) => p.isDefault);
      products = [...realProducts, ...defaults];

      saveOrderFromProducts();
      renderProducts();
      renderAdminList();
      showToast("Product order updated");

      await persistSortOrderToSupabase(realProducts.map((p) => p.id));
    });

    item.addEventListener("dragend", () => {
      draggedProductId = null;
      clearIndicators();
    });
  });
}

// Cart Functions
window.addToCart = function(productId) {
  const product = products.find((p) => String(p.id) === String(productId));
  if (!product) return;

  const selectedSize = $(`size-${productId}`)?.value || product.sizes[0] || "42";
  const existing = cart.find((item) => String(item.id) === String(productId) && item.size === selectedSize);

  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      id: product.id,
      size: selectedSize,
      qty: 1
    });
  }

  saveCart();
  renderCart();
  logActivity("add_to_cart", `${product.name} (Size ${selectedSize})`);
  showToast(`${product.name} (Size ${selectedSize}) added to cart`);
};

window.updateQty = function(index, change) {
  if (!cart[index]) return;
  cart[index].qty += change;
  if (cart[index].qty <= 0) cart.splice(index, 1);
  saveCart();
  renderCart();
};

window.removeFromCart = function(index) {
  if (!cart[index]) return;
  const pricing = getCartItemPricing(cart[index]);
  cart.splice(index, 1);
  saveCart();
  renderCart();
  showToast(`${pricing.name || "Item"} removed from cart`);
};

function renderCart() {
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const totalFormatted = formatMWK(getCartTotal());
  const hasMissing = hasLoadedRealCatalog && hasUnavailableCartItems();
  const checkoutBtn = $("openCheckoutBtn");

  if (cartCountEl) cartCountEl.textContent = totalCount;
  if (cartTotalEl) cartTotalEl.textContent = totalFormatted;
  if (checkoutTotalEl) checkoutTotalEl.textContent = totalFormatted;
  if (checkoutBtn) checkoutBtn.disabled = cart.length === 0 || hasMissing;

  if (cartNoticeEl) {
    if (hasMissing) {
      cartNoticeEl.textContent = "One or more shoes in your cart were removed or are unavailable. Remove them before requesting an order.";
      cartNoticeEl.classList.remove("hidden");
    } else {
      cartNoticeEl.textContent = "";
      cartNoticeEl.classList.add("hidden");
    }
  }

  if (!cartItemsEl) return;

  if (cart.length === 0) {
    cartItemsEl.innerHTML = `<p style="color:var(--muted);">Your cart is empty.</p>`;
    return;
  }

  cartItemsEl.innerHTML = cart.map((item, idx) => {
    const pricing = getCartItemPricing(item);
    const isMissing = hasLoadedRealCatalog && pricing.isMissing;
    const metaText = isMissing
      ? `Size ${item.size} • Removed / unavailable`
      : `Size ${item.size} • ${formatMWK(pricing.price)}${
          pricing.salePercent > 0
            ? ` • <s>${formatMWK(pricing.basePrice)}</s> ${formatSaleLabel(pricing.salePercent)}`
            : ""
        }`;
    const safeImage = isMissing ? DEFAULT_PRODUCTS[0].image : pricing.image;
    const safeName = isMissing ? "Unavailable shoe" : pricing.name;

    return `
      <div class="cart-item ${isMissing ? "cart-item-missing" : ""}">
        <img src="${safeImage}" alt="${safeName}" />
        <div class="cart-item-details">
          <strong>${safeName}</strong><br />
          <small style="color:var(--muted);">${metaText}</small>
          <div class="qty-controls">
            <button onclick="updateQty(${idx}, -1)" ${isMissing ? "disabled" : ""}>-</button>
            <span>${item.qty}</span>
            <button onclick="updateQty(${idx}, 1)" ${isMissing ? "disabled" : ""}>+</button>
          </div>
        </div>
        <button class="remove-item-btn" onclick="removeFromCart(${idx})" title="Remove item" aria-label="Remove item">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
            <path d="M10 11v6"></path>
            <path d="M14 11v6"></path>
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
          </svg>
        </button>
      </div>
    `;
  }).join("");
}

// Delete Product (Supabase DB + Storage cleanup, authenticated only)
window.deleteProduct = async function(productId) {
  if (!(await ensureAdminSession())) return;

  const target = products.find((p) => String(p.id) === String(productId));

  const { error } = await supabase
    .from("sneakers")
    .delete()
    .eq("id", productId);

  if (error) {
    console.error("Delete error:", error);
    showToast(error.message || "Could not delete shoe from Supabase.");
    return;
  }

  if (target?.storagePath) {
    await supabase.storage.from(BUCKET_NAME).remove([target.storagePath]);
  }

  setSavedSalePercent(productId, 0);

  if (String(editingProductId) === String(productId)) {
    resetProductForm();
  }

  cart = cart.filter((item) => String(item.id) !== String(productId));
  saveCart();
  renderCart();
  await loadProducts();
  showToast("Product removed");
};

// Image Upload Preview
$("prodImage")?.addEventListener("change", function(e) {
  const file = e.target.files?.[0];
  selectedImageFile = file || null;
  if (!file) {
    if (editingProductId && editingImageUrl && imagePreview) {
      imagePreview.src = editingImageUrl;
      imagePreview.classList.remove("hidden");
    } else {
      imagePreview?.classList.add("hidden");
    }
    return;
  }
  if (imagePreview) {
    imagePreview.src = URL.createObjectURL(file);
    imagePreview.classList.remove("hidden");
  }
});

// Cancel Edit
$("cancelEditBtn")?.addEventListener("click", () => {
  resetProductForm();
  showToast("Edit cancelled");
});

// Add / Update Product Form -> Supabase Storage + public.sneakers
$("productForm")?.addEventListener("submit", async function(e) {
  e.preventDefault();
  if (!(await ensureAdminSession())) return;

  const isEditing = editingProductId !== null;
  if (!isEditing && !selectedImageFile) {
    alert("Please upload a shoe image.");
    return;
  }

  const submitBtn = this.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = isEditing ? "Updating..." : "Uploading...";
  }

  try {
    let imageUrl = editingImageUrl;
    let uploadedPath = null;

    if (selectedImageFile) {
      const ext = (selectedImageFile.name.split(".").pop() || "jpg")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      uploadedPath = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || "jpg"}`;

      const { error: uploadError } = await supabase.storage
        .from(BUCKET_NAME)
        .upload(uploadedPath, selectedImageFile, {
          cacheControl: "3600",
          upsert: false
        });
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from(BUCKET_NAME)
        .getPublicUrl(uploadedPath);
      imageUrl = urlData.publicUrl;
    }

    const category = $("prodCategory").value;
    const sizesText = $("prodSizes").value.trim();
    const salePercent = parseSalePercent($("prodSale")?.value);

    const payload = {
      name: $("prodName").value.trim(),
      brand: category,
      category,
      sizes: sizesText,
      price_mwk: Number($("prodPrice").value),
      image_url: imageUrl,
      sale_percent: salePercent
    };

    if (isEditing) {
      const { error: updateError } = await supabase
        .from("sneakers")
        .update(payload)
        .eq("id", editingProductId);
      if (updateError) throw updateError;

      setSavedSalePercent(editingProductId, salePercent);

      if (uploadedPath && editingStoragePath && editingStoragePath !== uploadedPath) {
        await supabase.storage.from(BUCKET_NAME).remove([editingStoragePath]);
      }

      showToast(salePercent > 0 ? `Updated with ${formatSaleLabel(salePercent)}` : "Shoe updated!");
    } else {
      const nextSortOrder = products.filter((p) => !p.isDefault).length;
      const { data: inserted, error: insertError } = await supabase
        .from("sneakers")
        .insert({ ...payload, stock: 1, sort_order: nextSortOrder })
        .select()
        .single();
      if (insertError) throw insertError;

      if (inserted?.id) {
        setSavedSalePercent(inserted.id, salePercent);
      }

      showToast("Shoe added to FootprintMW!");
    }

    resetProductForm();
    await loadProducts();
  } catch (err) {
    console.error("Save product error:", err);
    showToast(err.message || "Save failed. Check console.");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = editingProductId !== null ? "Update Shoe" : "Add Shoe to Store";
    }
  }
});

// Admin Login & Logout
$("adminLoginForm")?.addEventListener("submit", async function(e) {
  e.preventDefault();
  const email = $("adminEmail")?.value.trim();
  const password = $("adminPassword")?.value;
  const submitBtn = this.querySelector('button[type="submit"]');

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Signing in...";
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    this.reset();
    syncAdminAuthUI(data.session);
    await loadProducts();
    showToast("Signed in to Admin");
  } catch (err) {
    console.error("Admin sign-in error:", err);
    showToast(err.message || "Invalid admin credentials.");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign In to Admin";
    }
  }
});

$("adminLogoutBtn")?.addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();
  if (error) {
    showToast(error.message || "Could not sign out.");
    return;
  }
  resetProductForm();
  syncAdminAuthUI(null);
  adminModal?.classList.add("hidden");
  showToast("Signed out");
});

// Search & Navigation Listeners
$("searchInput")?.addEventListener("input", (e) => {
  searchQuery = e.target.value;
  renderProducts();
});

document.querySelectorAll(".nav-link").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    const isHomeTop = btn.tagName === "A" && btn.getAttribute("href") === "#top";
    if (isHomeTop) {
      e.preventDefault();
      window.filterBy("All");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    window.filterBy(btn.dataset.category);
    document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" });
  });
});

document.querySelectorAll(".brand-logo").forEach((link) => {
  link.addEventListener("click", (e) => {
    if (link.getAttribute("href") === "#top") {
      e.preventDefault();
      window.filterBy("All");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
});

$("viewAllBtn")?.addEventListener("click", () => {
  searchQuery = "";
  if ($("searchInput")) $("searchInput").value = "";
  window.filterBy("All");
});

// Dark/Light Mode Toggle + Moon/Sun Swap
const moonIcon = $("moonIcon");
const sunIcon = $("sunIcon");

function syncThemeIcons() {
  const isDark = document.body.classList.contains("dark-mode");
  moonIcon?.classList.toggle("hidden", isDark);
  sunIcon?.classList.toggle("hidden", !isDark);
  localStorage.setItem("footprintmw_theme", isDark ? "dark" : "light");
}

if (localStorage.getItem("footprintmw_theme") === "dark") {
  document.body.classList.add("dark-mode");
}
syncThemeIcons();

$("themeToggleBtn")?.addEventListener("click", () => {
  document.body.classList.toggle("dark-mode");
  syncThemeIcons();
});

// Modal & Drawer Toggles
$("adminToggleBtn")?.addEventListener("click", async () => {
  const { data } = await supabase.auth.getSession();
  syncAdminAuthUI(data?.session || null);
  adminModal?.classList.remove("hidden");
});
$("closeAdminBtn")?.addEventListener("click", () => adminModal?.classList.add("hidden"));

$("cartToggleBtn")?.addEventListener("click", async () => {
  await loadProducts();
  cartDrawer?.classList.remove("hidden");
});
$("closeCartBtn")?.addEventListener("click", () => cartDrawer?.classList.add("hidden"));

$("openCheckoutBtn")?.addEventListener("click", async () => {
  if (cart.length === 0) {
    showToast("Add a shoe to your cart first!");
    return;
  }
  await loadProducts();
  if (hasUnavailableCartItems()) {
    showToast("Remove unavailable shoes from your cart before requesting an order.");
    cartDrawer?.classList.remove("hidden");
    return;
  }
  if (checkoutTotalEl) checkoutTotalEl.textContent = formatMWK(getCartTotal());
  renderPaymentDetails();
  cartDrawer?.classList.add("hidden");
  checkoutModal?.classList.remove("hidden");
});
$("closeCheckoutBtn")?.addEventListener("click", () => checkoutModal?.classList.add("hidden"));

payMethodSelect?.addEventListener("change", renderPaymentDetails);

copyPaymentBtn?.addEventListener("click", async () => {
  const method = payMethodSelect?.value || "Airtel Money";
  const info = PAYMENT_METHODS[method];
  if (!info) return;

  try {
    await navigator.clipboard.writeText(info.copyText);
    showToast(`${method} details copied`);
  } catch {
    showToast("Could not copy automatically");
  }
});

// Order Request Submit -> Direct App Jump (Mobile) + Availability Check Message
$("checkoutForm")?.addEventListener("submit", function(e) {
  e.preventDefault();

  if (cart.length === 0) {
    showToast("Your cart is empty.");
    return;
  }

  if (hasLoadedRealCatalog && hasUnavailableCartItems()) {
    showToast("Remove unavailable shoes before requesting an order.");
    return;
  }

  const orderCode = generateOrderCode();
  const fullName = $("custName")?.value.trim() || "";
  const phoneNumber = $("custPhone")?.value.trim() || "";
  const deliveryLocation = $("custLocation")?.value.trim() || "";
  const paymentMethod = payMethodSelect?.value || "Airtel Money";

  const itemsSummary = cart
    .map((item) => {
      const pricing = getCartItemPricing(item);
      const saleTag = pricing.salePercent > 0 ? ` [${formatSaleLabel(pricing.salePercent)}]` : "";
      return `- ${pricing.name} | Size ${item.size} | Qty ${item.qty}${saleTag} | ${formatMWK(pricing.lineTotal)}`;
    })
    .join("\n");

  const orderTotal = formatMWK(getCartTotal());

  const message = `Hi FootprintMW! I'd like to request an order and confirm size availability before paying:

*Order Ref:* ${orderCode}
*Name:* ${fullName}
*Phone:* ${phoneNumber}
*Delivery Location:* ${deliveryLocation}
*Preferred Payment:* ${paymentMethod}

*Items:*
${itemsSummary}

*Order Total:* ${orderTotal}

Please confirm if my size(s) are in stock and share payment details. Thanks!`;

  logActivity("order_request", `${orderCode} | ${orderTotal}`);

  const encodedText = encodeURIComponent(message);
  const waWebUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodedText}`;
  const waAppUrl = `whatsapp://send?phone=${WHATSAPP_NUMBER}&text=${encodedText}`;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  cart = [];
  saveCart();
  renderCart();
  this.reset();
  checkoutModal?.classList.add("hidden");
  showToast(`Order ${orderCode} opening in WhatsApp`);

  if (isMobile) {
    window.location.href = waAppUrl;
    setTimeout(() => {
      if (!document.hidden) {
        window.location.href = waWebUrl;
      }
    }, 1200);
  } else {
    window.open(waWebUrl, "_blank", "noopener,noreferrer");
  }
});

// Realtime DB Sync
supabase
  .channel("sneakers-realtime")
  .on("postgres_changes", { event: "*", schema: "public", table: "sneakers" }, () => {
    scheduleLiveCatalogSync();
  })
  .subscribe();

supabase.auth.onAuthStateChange((_event, session) => {
  syncAdminAuthUI(session);
});

// Initial boot
(async function init() {
  const { data } = await supabase.auth.getSession();
  syncAdminAuthUI(data?.session || null);
  renderCart();
  renderPaymentDetails();
  await loadProducts();
  logActivity("page_view", window.location.pathname || "/");
})();