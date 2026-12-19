import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// FootprintMW WhatsApp number (265 + number without leading 0)
const WHATSAPP_NUMBER = "265996337374";

// Supabase configuration (lgvwlqxqamihtfaxvbkm)
const SUPABASE_URL = "https://lgvwlqxqamihtfaxvbkm.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_JLb2qngqCXO1gVxKfSK7Mg_ulwTYA0K";
const BUCKET_NAME = "sneaker-images";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const PAYMENT_METHODS = {
  "Airtel Money": {
    title: "Airtel Money Details",
    rows: [
      { label: "Number", value: "0996337374" },
      { label: "Account Name", value: "Prince Mpanganeni" }
    ],
    copyText: "Airtel Money: 0996337374 (Prince Mpanganeni)"
  },
  "TNM Mpamba": {
    title: "TNM Mpamba Details",
    rows: [
      { label: "Number", value: "0882818666" },
      { label: "Account Name", value: "Prince Mpanganeni" }
    ],
    copyText: "TNM Mpamba: 0882818666 (Prince Mpanganeni)"
  },
  "Bank Transfer": {
    title: "Bank Transfer Details",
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

const $ = (id) => document.getElementById(id);

const productGrid = $("productGrid");
const adminProductList = $("adminProductList");
const cartItemsEl = $("cartItems");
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

function getCartTotal() {
  return cart.reduce((sum, item) => sum + Number(item.price) * item.qty, 0);
}

function showToast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toastEl.classList.add("hidden"), 3000);
}

function saveCart() {
  try {
    localStorage.setItem("footprintmw_cart", JSON.stringify(cart));
  } catch (err) {
    console.error("Cart save error:", err);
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
  return {
    id: row.id,
    name: row.name,
    price: Number(row.price_mwk ?? row.price ?? 0),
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
  const { data, error } = await supabase
    .from("sneakers")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Supabase load error:", error);
    showToast("Could not load inventory from Supabase.");
    products = [...DEFAULT_PRODUCTS];
  } else if (data && data.length > 0) {
    products = data.map(normalizeRow);
  } else {
    products = [...DEFAULT_PRODUCTS];
  }

  renderProducts();
  renderAdminList();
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

  productGrid.innerHTML = filtered.map((p) => `
    <div class="card">
      <div class="card-image-box">
        <span class="badge-new">NEW</span>
        <img src="${p.image}" alt="${p.name}" />
        <button class="card-hover-cta" onclick="addToCart('${p.id}')">Add to Cart</button>
      </div>
      <div class="card-row">
        <div class="card-title">${p.name}</div>
        <div class="card-price">${formatMWK(p.price)}</div>
      </div>
      <div class="card-meta">
        <span class="card-category">${p.category}</span>
        <select class="size-select" id="size-${p.id}">
          ${p.sizes.map((s) => `<option value="${s}">Size ${s}</option>`).join("")}
        </select>
      </div>
    </div>
  `).join("");
}

window.filterBy = function(category) {
  currentCategory = category;
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.category === category);
  });
  renderProducts();
};

// Render Admin List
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

  adminProductList.innerHTML = realProducts.map((p) => `
    <div class="admin-item">
      <div class="admin-item-info">
        <img src="${p.image}" alt="${p.name}" />
        <div>
          <strong>${p.name}</strong><br />
          <small style="color:var(--muted);">${formatMWK(p.price)} • ${p.category} • Sizes: ${p.sizes.join(", ")}</small>
        </div>
      </div>
      <button class="btn-danger" onclick="deleteProduct('${p.id}')">Delete</button>
    </div>
  `).join("");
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
      name: product.name,
      price: product.price,
      image: product.image,
      size: selectedSize,
      qty: 1
    });
  }

  saveCart();
  renderCart();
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
  const removed = cart.splice(index, 1)[0];
  saveCart();
  renderCart();
  showToast(`${removed.name} removed from cart`);
};

function renderCart() {
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const totalFormatted = formatMWK(getCartTotal());

  if (cartCountEl) cartCountEl.textContent = totalCount;
  if (cartTotalEl) cartTotalEl.textContent = totalFormatted;
  if (checkoutTotalEl) checkoutTotalEl.textContent = totalFormatted;
  if (!cartItemsEl) return;

  if (cart.length === 0) {
    cartItemsEl.innerHTML = `<p style="color:var(--muted);">Your cart is empty.</p>`;
    return;
  }

  cartItemsEl.innerHTML = cart.map((item, idx) => `
    <div class="cart-item">
      <img src="${item.image}" alt="${item.name}" />
      <div class="cart-item-details">
        <strong>${item.name}</strong><br />
        <small style="color:var(--muted);">Size ${item.size} • ${formatMWK(item.price)}</small>
        <div class="qty-controls">
          <button onclick="updateQty(${idx}, -1)">-</button>
          <span>${item.qty}</span>
          <button onclick="updateQty(${idx}, 1)">+</button>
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
  `).join("");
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
    imagePreview?.classList.add("hidden");
    return;
  }
  if (imagePreview) {
    imagePreview.src = URL.createObjectURL(file);
    imagePreview.classList.remove("hidden");
  }
});

// Add Product Form -> Upload to Storage + Insert into public.sneakers
$("productForm")?.addEventListener("submit", async function(e) {
  e.preventDefault();
  if (!(await ensureAdminSession())) return;

  if (!selectedImageFile) {
    alert("Please upload a shoe image.");
    return;
  }

  const submitBtn = this.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Uploading...";
  }

  try {
    const ext = (selectedImageFile.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const filePath = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || "jpg"}`;

    const { error: uploadError } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(filePath, selectedImageFile, {
        cacheControl: "3600",
        upsert: false
      });
    if (uploadError) throw uploadError;

    const { data: urlData } = supabase.storage
      .from(BUCKET_NAME)
      .getPublicUrl(filePath);

    const category = $("prodCategory").value;
    const sizesText = $("prodSizes").value.trim();

    const payload = {
      name: $("prodName").value.trim(),
      brand: category,
      category,
      sizes: sizesText,
      price_mwk: Number($("prodPrice").value),
      stock: 1,
      image_url: urlData.publicUrl
    };

    const { error: insertError } = await supabase
      .from("sneakers")
      .insert(payload);
    if (insertError) throw insertError;

    this.reset();
    selectedImageFile = null;
    imagePreview?.classList.add("hidden");
    await loadProducts();
    showToast("Shoe added to FootprintMW!");
  } catch (err) {
    console.error("Add product error:", err);
    showToast(err.message || "Upload failed. Check console.");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Add Shoe to Store";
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

$("cartToggleBtn")?.addEventListener("click", () => cartDrawer?.classList.remove("hidden"));
$("closeCartBtn")?.addEventListener("click", () => cartDrawer?.classList.add("hidden"));

$("openCheckoutBtn")?.addEventListener("click", () => {
  if (cart.length === 0) {
    showToast("Add a shoe to your cart first!");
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
    showToast("Could not copy automatically — select the number manually.");
  }
});

// Checkout -> Direct WhatsApp
$("checkoutForm")?.addEventListener("submit", function(e) {
  e.preventDefault();
  if (cart.length === 0) {
    showToast("Your cart is empty.");
    return;
  }

  const name = $("custName").value.trim();
  const phone = $("custPhone").value.trim();
  const location = $("custLocation").value.trim();
  const method = $("payMethod").value;
  const paymentInfo = PAYMENT_METHODS[method]?.copyText || method;
  const orderRef = "FPMW-" + Math.floor(1000 + Math.random() * 9000);
  const totalFormatted = formatMWK(getCartTotal());

  const itemsList = cart.map((item) =>
    `• ${item.name} (Size ${item.size}) x${item.qty} - ${formatMWK(item.price * item.qty)}`
  ).join("\n");

  const message =
    `*NEW ORDER - FOOTPRINTMW*\n` +
    `Ref: ${orderRef}\n\n` +
    `*Customer*\n` +
    `Name: ${name}\n` +
    `Phone: ${phone}\n` +
    `Location: ${location}\n` +
    `Payment Method: ${method}\n` +
    `Payment Details: ${paymentInfo}\n\n` +
    `*Items*\n${itemsList}\n\n` +
    `*Total: ${totalFormatted}*\n\n` +
    `I am attaching my proof of payment screenshot next.`;

  const whatsappURL = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
  const waWindow = window.open(whatsappURL, "_blank", "noopener,noreferrer");
  if (!waWindow) window.location.href = whatsappURL;

  cart = [];
  saveCart();
  renderCart();
  this.reset();
  renderPaymentDetails();
  checkoutModal?.classList.add("hidden");
  showToast(`Order ${orderRef} opened in WhatsApp. Attach your screenshot!`);
});

// Initial Session + Render
const { data: initialAuth } = await supabase.auth.getSession();
syncAdminAuthUI(initialAuth?.session || null);

supabase.auth.onAuthStateChange((_event, nextSession) => {
  syncAdminAuthUI(nextSession);
});

renderCart();
renderPaymentDetails();
loadProducts();