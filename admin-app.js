/**
 * Modern CMS - Core Logic (34 PHONE BBA)
 * Supports Phones ("phones") & Accessories ("accessories") with Firebase Firestore
 * and safe backward compatibility for legacy phone documents.
 */

const ACCESSORY_SUBCATEGORIES = {
    'chargers': 'شواحن',
    'earphones': 'سماعات',
    'cases': 'محافظ وأغطية',
    'screen-protectors': 'واقيات شاشة',
    'cables': 'كوابل',
    'powerbanks': 'باوربانك',
    'adapters': 'محولات وموصلات',
    'mounts': 'حوامل وملحقات سيارة',
    'smartwatch': 'إكسسوارات الساعات',
    'other': 'أخرى'
};

const app = {
    // Firebase instances (populated in init)
    db: null,
    auth: null,
    unsubscribeProducts: null,
    unsubscribeArticles: null,

    // Initial State
    state: {
        currentUser: null,
        authReady: false,
        articles: [],
        products: [],
        media: JSON.parse(localStorage.getItem('cms_media')) || [],
        activeView: 'dashboard',
        editingId: null,
        tempFiles: [],
        tempOrderFiles: [],
        hasAutoEdited: false,
        hardcodedProducts: {},
        productFilters: {
            search: '',
            category: 'all',
            subcategory: 'all',
            availability: 'all',
            minPrice: '',
            maxPrice: '',
            sort: 'newest'
        }
    },

    // Initialization
    async init() {
        // --- FIREBASE CONFIGURATION ---
        const firebaseConfig = {
            apiKey: "AIzaSyD-7y_ISkDUaTi2guJQcweBC_dID1LkvFM",
            authDomain: "phone-bba.firebaseapp.com",
            projectId: "phone-bba",
            storageBucket: "phone-bba.firebasestorage.app",
            messagingSenderId: "183935757816",
            appId: "1:183935757816:web:c694c25a9913bf3a7d3a0d",
            measurementId: "G-0227S4C60W"
        };

        // Initialize Firebase App, Firestore & Auth (Compat SDK)
        if (!firebase.apps.length) {
            firebase.initializeApp(firebaseConfig);
        }
        const db = firebase.firestore();
        const auth = firebase.auth();
        app.db = db;
        app.auth = auth;

        // Verify Auth SDK loaded properly
        if (!auth || typeof auth.onAuthStateChanged !== 'function') {
            console.error('[Firebase Auth] firebase-auth-compat.js failed to load.');
            this.showAuth();
            this.handlers.showLoginError('تعذّر تحميل خدمة Firebase Authentication. تحقق من ملف admin.html واتصال الإنترنت.');
            return;
        }

        // Remove any legacy fake/local session keys on startup
        this.clearLegacySessionKeys();

        // --- DEEP LINK HANDLING ---
        const handleDeepLink = () => {
            const params = new URLSearchParams(window.location.search);
            const productIdToEdit = params.get('editProduct');
            if (productIdToEdit && this.auth.currentUser && !this.state.hasAutoEdited) {
                if (this.state.products.length > 0) {
                    this.state.hasAutoEdited = true;
                    this.handlers.editProduct(productIdToEdit);
                    window.history.replaceState({}, document.title, window.location.pathname);
                } else {
                    setTimeout(handleDeepLink, 500);
                }
            }
        };

        // --- SINGLE SOURCE OF TRUTH: onAuthStateChanged ---
        auth.onAuthStateChanged(user => {
            app.state.authReady = true;

            if (user) {
                app.state.currentUser = user;
                console.info('[Firebase Auth] Authenticated user:', user.email, '| UID:', user.uid);
                app.startCloudSync();
                app.showDashboard();
                handleDeepLink();
            } else {
                app.state.currentUser = null;
                app.stopCloudSync();
                app.clearLegacySessionKeys();
                app.state.products = [];
                app.state.articles = [];
                // Close any open editor modals so protected content never stays visible
                const prodModal = document.getElementById('product-modal');
                const artModal = document.getElementById('editor-modal');
                if (prodModal) prodModal.style.display = 'none';
                if (artModal) artModal.style.display = 'none';
                console.info('[Firebase Auth] No active user session.');
                app.showAuth();
            }
        });
    },

    clearLegacySessionKeys() {
        try {
            localStorage.removeItem('cms_session');
            localStorage.removeItem('cms_users');
            sessionStorage.removeItem('cms_session');
            sessionStorage.removeItem('cms_users');
        } catch (e) {
            console.warn('Could not clear legacy session keys:', e);
        }
    },

    requireAuth(actionLabel = 'تنفيذ هذه العملية') {
        const user = app.auth && app.auth.currentUser;
        if (!user) {
            console.warn(`[Auth Guard] Blocked "${actionLabel}" — no authenticated Firebase user.`);
            app.state.currentUser = null;
            app.stopCloudSync();
            app.clearLegacySessionKeys();
            app.showAuth();
            app.handlers.showLoginError('انتهت جلسة تسجيل الدخول أو لم يتم المصادقة. يرجى تسجيل الدخول بحساب الإدارة للمتابعة.');
            return null;
        }
        return user;
    },

    startCloudSync() {
        if (!app.db || !app.auth || !app.auth.currentUser) return;
        // Avoid duplicating listeners if already attached
        if (app.unsubscribeProducts || app.unsubscribeArticles) return;

        app.unsubscribeProducts = app.db.collection('products').onSnapshot(snap => {
            app.state.products = snap.docs
                .map(doc => ({ id: doc.id, ...doc.data() }))
                .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

            // Safe local cache mirror for backup/inspection only (never used for auth)
            try {
                localStorage.setItem('cms_products', JSON.stringify(app.state.products));
            } catch (e) {
                console.warn('Could not mirror products to localStorage (quota exceeded).');
            }

            if (app.state.activeView === 'dashboard') {
                app.router('dashboard');
            } else if (app.state.activeView === 'products' || app.state.activeView === 'accessories') {
                const wrapper = document.getElementById('products-table-wrapper');
                if (wrapper) {
                    app.updateFilteredProductsUI();
                } else {
                    app.router(app.state.activeView);
                }
            }
        }, err => {
            console.error('Firestore products snapshot error:', err.code, err.message);
        });

        app.unsubscribeArticles = app.db.collection('articles').onSnapshot(snap => {
            app.state.articles = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            try {
                localStorage.setItem('cms_articles', JSON.stringify(app.state.articles));
            } catch (e) {
                console.warn('Could not mirror articles to localStorage.');
            }
            if (app.state.activeView === 'content' || app.state.activeView === 'dashboard') {
                app.router(app.state.activeView);
            }
        }, err => {
            console.error('Firestore articles snapshot error:', err.code, err.message);
        });
    },

    stopCloudSync() {
        if (typeof app.unsubscribeProducts === 'function') {
            app.unsubscribeProducts();
            app.unsubscribeProducts = null;
        }
        if (typeof app.unsubscribeArticles === 'function') {
            app.unsubscribeArticles();
            app.unsubscribeArticles = null;
        }
    },

    // UI Switching
    showAuth() {
        document.getElementById('auth-section').style.display = 'flex';
        document.getElementById('dashboard-section').style.display = 'none';
        const loading = document.getElementById('auth-loading');
        const form = document.getElementById('login-form');
        if (loading) loading.style.display = 'none';
        if (form) form.style.display = 'block';
    },

    showDashboard() {
        if (!app.auth || !app.auth.currentUser) {
            app.showAuth();
            return;
        }
        document.getElementById('auth-section').style.display = 'none';
        document.getElementById('dashboard-section').style.display = 'flex';
        this.router('dashboard');
    },

    router(view, options = {}) {
        if (!app.auth || !app.auth.currentUser) {
            app.showAuth();
            return;
        }
        this.state.activeView = view;
        const container = document.getElementById('content-view');

        if (view === 'accessories') {
            this.state.productFilters.category = 'accessories';
        } else if (view === 'products' && options.category) {
            this.state.productFilters.category = options.category;
            this.state.productFilters.subcategory = 'all';
        }

        document.querySelectorAll('.nav-link').forEach(link => {
            link.classList.remove('active');
            const dataView = link.getAttribute('data-view');
            if (dataView) {
                if (dataView === view) link.classList.add('active');
            } else if (link.innerText.includes(this.getViewName(view))) {
                link.classList.add('active');
            }
        });

        switch (view) {
            case 'dashboard': this.renderDashboard(container); break;
            case 'content': this.renderContent(container); break;
            case 'products':
            case 'accessories':
                this.renderProducts(container);
                break;
            case 'media': this.renderMedia(container); break;
            case 'users': this.renderUsers(container); break;
        }
    },

    getViewName(view) {
        const names = {
            'dashboard': 'الرئيسية',
            'content': 'المقالات',
            'products': 'الهواتف',
            'accessories': 'الإكسسوارات',
            'media': 'الوسائط',
            'users': 'المستخدمين'
        };
        return names[view] || '';
    },

    // Rendering Logic
    renderDashboard(container) {
        const phones = this.state.products.filter(p => this.utils.getCategory(p) === 'phones');
        const accessories = this.state.products.filter(p => this.utils.getCategory(p) === 'accessories');

        const userLabel = this.state.currentUser
            ? (this.state.currentUser.displayName || this.state.currentUser.email || 'Admin')
            : '';

        container.innerHTML = `
            <div class="header-bar fade-in">
                <h1>مرحباً، ${this.utils.escapeHtml(userLabel)}</h1>
                <div style="display: flex; flex-wrap: wrap; gap: 0.75rem;">
                    <button class="btn-primary" onclick="app.handlers.openModal()" style="width: auto; padding: 0.7rem 1.25rem;">+ مقال جديد</button>
                    <button class="btn-primary" onclick="app.handlers.openProdModal('phones')" style="width: auto; padding: 0.7rem 1.25rem;">+ هاتف جديد</button>
                    <button class="btn-primary" onclick="app.handlers.openProdModal('accessories')" style="width: auto; padding: 0.7rem 1.25rem; background: var(--accent);">+ إكسسوار جديد</button>
                </div>
            </div>
            
            <div class="stats-grid fade-in">
                <div class="stat-card" style="cursor: pointer;" onclick="app.router('products', { category: 'phones' })">
                    <div class="label">الهواتف</div>
                    <div class="value">${phones.length}</div>
                </div>
                <div class="stat-card" style="cursor: pointer;" onclick="app.router('accessories')">
                    <div class="label">الإكسسوارات</div>
                    <div class="value" style="color: var(--accent);">${accessories.length}</div>
                </div>
                <div class="stat-card" style="cursor: pointer;" onclick="app.router('content')">
                    <div class="label">إجمالي المقالات</div>
                    <div class="value">${this.state.articles.length}</div>
                </div>
                <div class="stat-card" style="cursor: pointer;" onclick="app.router('media')">
                    <div class="label">الوسائط</div>
                    <div class="value">${this.state.media.length}</div>
                </div>
            </div>

            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 1.5rem; margin-top: 2rem;">
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.85rem;">
                        <h2>أحدث الهواتف</h2>
                        <button class="btn-secondary" onclick="app.router('products', { category: 'phones' })">عرض الكل</button>
                    </div>
                    <div class="content-card fade-in">
                        ${this.renderProductTable(phones.slice(0, 4))}
                    </div>
                </div>
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.85rem;">
                        <h2>أحدث الإكسسوارات</h2>
                        <button class="btn-secondary" onclick="app.router('accessories')">عرض الكل</button>
                    </div>
                    <div class="content-card fade-in">
                        ${this.renderProductTable(accessories.slice(0, 4))}
                    </div>
                </div>
            </div>

            <div style="margin-top: 2rem;">
                <h2 style="margin-bottom: 0.85rem;">أحدث المقالات</h2>
                <div class="content-card fade-in">
                    ${this.renderArticleTable(this.state.articles.slice(0, 3))}
                </div>
            </div>
        `;
    },

    renderProducts(container) {
        const f = this.state.productFilters;
        const isAccessoriesView = f.category === 'accessories';
        const heading = isAccessoriesView
            ? 'إدارة الإكسسوارات'
            : (f.category === 'phones' ? 'إدارة الهواتف' : 'إدارة جميع المنتجات');

        container.innerHTML = `
            <div class="header-bar fade-in">
                <h1>${heading}</h1>
                <div style="display: flex; flex-wrap: wrap; gap: 0.6rem;">
                    <button class="btn-secondary" onclick="app.handlers.exportProductsJSON()" title="تصدير نسخة احتياطية JSON">⬇ تصدير JSON</button>
                    <button class="btn-primary" onclick="app.handlers.openProdModal('phones')" style="width: auto; padding: 0.7rem 1.25rem;">+ هاتف جديد</button>
                    <button class="btn-primary" onclick="app.handlers.openProdModal('accessories')" style="width: auto; padding: 0.7rem 1.25rem; background: var(--accent);">+ إكسسوار جديد</button>
                </div>
            </div>

            <!-- Filter Bar -->
            <div class="filter-bar fade-in">
                <div class="filter-row-secondary">
                    <div class="category-pills" id="admin-cat-pills">
                        <button type="button" class="pill-btn ${f.category === 'all' ? 'active' : ''}" data-cat="all"
                            onclick="app.handlers.setFilter('category', 'all', true)">الكل (${this.state.products.length})</button>
                        <button type="button" class="pill-btn ${f.category === 'phones' ? 'active' : ''}" data-cat="phones"
                            onclick="app.handlers.setFilter('category', 'phones', true)">الهواتف (${this.state.products.filter(p => this.utils.getCategory(p) === 'phones').length})</button>
                        <button type="button" class="pill-btn ${f.category === 'accessories' ? 'active' : ''}" data-cat="accessories"
                            onclick="app.handlers.setFilter('category', 'accessories', true)">الإكسسوارات (${this.state.products.filter(p => this.utils.getCategory(p) === 'accessories').length})</button>
                    </div>
                    <span id="products-count-label" style="font-size: 0.85rem; color: var(--text-muted);"></span>
                </div>

                <div class="filter-row">
                    <div class="filter-field">
                        <label>بحث (الاسم، الماركة، التوافق، الوصف، الوسوم)</label>
                        <input type="text" id="filter-search" value="${this.utils.escapeHtml(f.search)}"
                            placeholder="ابحث عن منتج..."
                            oninput="app.handlers.setFilter('search', this.value)">
                    </div>

                    <div class="filter-field">
                        <label>الفئة الفرعية (للإكسسوارات)</label>
                        <select id="filter-subcategory" onchange="app.handlers.setFilter('subcategory', this.value)">
                            <option value="all" ${f.subcategory === 'all' ? 'selected' : ''}>كل الفئات الفرعية</option>
                            ${Object.entries(ACCESSORY_SUBCATEGORIES).map(([key, label]) =>
            `<option value="${key}" ${f.subcategory === key ? 'selected' : ''}>${label}</option>`
        ).join('')}
                        </select>
                    </div>

                    <div class="filter-field">
                        <label>التوفر / المخزون</label>
                        <select id="filter-availability" onchange="app.handlers.setFilter('availability', this.value)">
                            <option value="all" ${f.availability === 'all' ? 'selected' : ''}>الكل</option>
                            <option value="inStock" ${f.availability === 'inStock' ? 'selected' : ''}>متوفر</option>
                            <option value="lowStock" ${f.availability === 'lowStock' ? 'selected' : ''}>مخزون منخفض (≤ 2)</option>
                            <option value="outOfStock" ${f.availability === 'outOfStock' ? 'selected' : ''}>نفذت الكمية</option>
                            <option value="sold" ${f.availability === 'sold' ? 'selected' : ''}>تم البيع</option>
                        </select>
                    </div>

                    <div class="filter-field">
                        <label>السعر (من - إلى)</label>
                        <div style="display: flex; gap: 0.4rem;">
                            <input type="number" id="filter-min-price" min="0" placeholder="من"
                                value="${this.utils.escapeHtml(f.minPrice)}"
                                oninput="app.handlers.setFilter('minPrice', this.value)">
                            <input type="number" id="filter-max-price" min="0" placeholder="إلى"
                                value="${this.utils.escapeHtml(f.maxPrice)}"
                                oninput="app.handlers.setFilter('maxPrice', this.value)">
                        </div>
                    </div>

                    <div class="filter-field">
                        <label>ترتيب</label>
                        <div style="display: flex; gap: 0.4rem;">
                            <select id="filter-sort" onchange="app.handlers.setFilter('sort', this.value)">
                                <option value="newest" ${f.sort === 'newest' ? 'selected' : ''}>الأحدث</option>
                                <option value="price-asc" ${f.sort === 'price-asc' ? 'selected' : ''}>السعر: الأقل</option>
                                <option value="price-desc" ${f.sort === 'price-desc' ? 'selected' : ''}>السعر: الأعلى</option>
                                <option value="stock-asc" ${f.sort === 'stock-asc' ? 'selected' : ''}>الأقل مخزوناً</option>
                            </select>
                            <button type="button" class="btn-secondary" onclick="app.handlers.resetFilters()" title="إعادة تعيين">↺</button>
                        </div>
                    </div>
                </div>
            </div>

            <div class="content-card fade-in" id="products-table-wrapper"></div>
        `;

        this.updateFilteredProductsUI();
    },

    getFilteredProducts() {
        const f = this.state.productFilters;
        const search = (f.search || '').trim().toLowerCase();
        const minP = f.minPrice !== '' ? parseFloat(f.minPrice) : null;
        const maxP = f.maxPrice !== '' ? parseFloat(f.maxPrice) : null;

        let list = this.state.products.filter(p => {
            const cat = this.utils.getCategory(p);
            if (f.category !== 'all' && cat !== f.category) return false;

            if (f.subcategory !== 'all') {
                if (cat !== 'accessories' || p.subcategory !== f.subcategory) return false;
            }

            const stock = this.utils.getStock(p);
            const inStock = this.utils.isInStock(p);
            const sold = this.utils.isSold(p);

            if (f.availability === 'inStock' && !inStock) return false;
            if (f.availability === 'lowStock' && !(inStock && stock > 0 && stock <= 2)) return false;
            if (f.availability === 'outOfStock' && (sold || stock > 0 || inStock)) return false;
            if (f.availability === 'sold' && !sold) return false;

            const priceVal = this.utils.getNumericPrice(p);
            if (minP !== null && !isNaN(minP) && priceVal < minP) return false;
            if (maxP !== null && !isNaN(maxP) && priceVal > maxP) return false;

            if (search) {
                const subLabel = ACCESSORY_SUBCATEGORIES[p.subcategory] || '';
                const compatText = this.utils.getCompatibilityList(p).join(' ');
                const badgesText = this.utils.getBadgesList(p).join(' ');
                const haystack = [
                    p.name, p.brand, p.description, p.color, p.storage, p.ram,
                    p.subcategory, subLabel, compatText, badgesText
                ].filter(Boolean).join(' ').toLowerCase();
                if (!haystack.includes(search)) return false;
            }

            return true;
        });

        switch (f.sort) {
            case 'price-asc':
                list.sort((a, b) => this.utils.getNumericPrice(a) - this.utils.getNumericPrice(b));
                break;
            case 'price-desc':
                list.sort((a, b) => this.utils.getNumericPrice(b) - this.utils.getNumericPrice(a));
                break;
            case 'stock-asc':
                list.sort((a, b) => this.utils.getStock(a) - this.utils.getStock(b));
                break;
            default:
                list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        }

        return list;
    },

    updateFilteredProductsUI() {
        const wrapper = document.getElementById('products-table-wrapper');
        const countLabel = document.getElementById('products-count-label');
        if (!wrapper) return;

        const filtered = this.getFilteredProducts();
        wrapper.innerHTML = this.renderProductTable(filtered);

        if (countLabel) {
            countLabel.textContent = `عرض ${filtered.length} من أصل ${this.state.products.length} منتج`;
        }

        // Update pill counts dynamically
        const pills = document.getElementById('admin-cat-pills');
        if (pills) {
            const phonesCount = this.state.products.filter(p => this.utils.getCategory(p) === 'phones').length;
            const accCount = this.state.products.filter(p => this.utils.getCategory(p) === 'accessories').length;
            const f = this.state.productFilters;
            pills.querySelectorAll('.pill-btn').forEach(btn => {
                const c = btn.getAttribute('data-cat');
                btn.classList.toggle('active', c === f.category);
                if (c === 'all') btn.textContent = `الكل (${this.state.products.length})`;
                if (c === 'phones') btn.textContent = `الهواتف (${phonesCount})`;
                if (c === 'accessories') btn.textContent = `الإكسسوارات (${accCount})`;
            });
        }
    },

    renderProductTable(products) {
        if (products.length === 0) {
            return '<p style="padding: 2rem; text-align: center; color: var(--text-muted)">لا توجد منتجات مطابقة حالياً</p>';
        }

        return `
            <div class="table-scroll">
                <table>
                    <thead>
                        <tr>
                            <th>المنتج</th>
                            <th>الثمن</th>
                            <th>المواصفات / التوافق</th>
                            <th>التوفر / المخزون</th>
                            <th>إجراءات</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${products.map(p => {
            const cat = this.utils.getCategory(p);
            const isAcc = cat === 'accessories';
            const thumb = this.utils.getPrimaryImage(p);
            const sold = this.utils.isSold(p);
            const stock = this.utils.getStock(p);
            const inStock = this.utils.isInStock(p);
            const currency = this.utils.getCurrencyLabel(p.currency);
            const priceVal = this.utils.getNumericPrice(p);
            const compareVal = this.utils.getComparePrice(p);
            const hasDiscount = compareVal !== null && compareVal > priceVal;
            const discountPct = hasDiscount ? Math.round(((compareVal - priceVal) / compareVal) * 100) : 0;
            const badges = this.utils.getBadgesList(p);
            const compat = this.utils.getCompatibilityList(p);
            const subLabel = ACCESSORY_SUBCATEGORIES[p.subcategory] || p.subcategory || 'إكسسوار';

            let detailsHtml = '';
            if (isAcc) {
                detailsHtml = `
                    <div style="font-size: 0.82rem; color: var(--text-main);">${this.utils.escapeHtml(subLabel)}</div>
                    ${compat.length > 0 ? `<div style="margin-top: 0.25rem;">${compat.slice(0, 3).map(c => `<span class="mini-tag">${this.utils.escapeHtml(c)}</span>`).join('')}${compat.length > 3 ? `<span class="mini-tag">+${compat.length - 3}</span>` : ''}</div>` : ''}
                `;
            } else {
                const phoneMeta = [
                    p.storage,
                    p.ram,
                    p.battery ? `🔋 ${String(p.battery).replace('%', '')}%` : '',
                    p.color
                ].filter(Boolean).map(v => this.utils.escapeHtml(v)).join(' | ');
                detailsHtml = `<div style="font-size: 0.8rem; color: var(--text-muted);">${phoneMeta || '-'}</div>`;
            }

            let stockBadgeHtml = '';
            if (sold) {
                stockBadgeHtml = '<span class="badge" style="background: var(--danger); color: white;">تم البيع (Sold)</span>';
            } else if (!inStock || stock <= 0) {
                stockBadgeHtml = '<span class="badge badge-danger">نفذت الكمية</span>';
            } else if (stock <= 2) {
                stockBadgeHtml = `<span class="badge badge-warning">مخزون منخفض (${stock})</span>`;
            } else {
                stockBadgeHtml = `<span class="badge badge-published">متوفر (${stock} قطعة)</span>`;
            }

            const catBadge = isAcc
                ? '<span class="cat-badge cat-badge-accessories">إكسسوار</span>'
                : '<span class="cat-badge cat-badge-phones">هاتف</span>';

            return `
                                <tr class="${sold ? 'sold-row' : ''}">
                                    <td>
                                        <div style="display: flex; align-items: center; gap: 0.65rem;">
                                            ${thumb ? `<img src="${this.utils.escapeAttr(thumb)}" style="width: 40px; height: 40px; border-radius: 6px; object-fit: cover; border: 1px solid var(--border);">` : '<div style="width:40px;height:40px;border-radius:6px;background:rgba(255,255,255,0.04);border:1px solid var(--border);"></div>'}
                                            <div style="${sold ? 'opacity: 0.65;' : ''}">
                                                <div style="font-weight: 600;">${this.utils.escapeHtml(p.name)}${catBadge}</div>
                                                <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 0.15rem;">
                                                    ${this.utils.escapeHtml(p.brand || '-')} ${p.condition === 'Used' ? '| مستعمل' : '| جديد'}
                                                </div>
                                                ${badges.length > 0 ? `<div style="margin-top: 0.2rem;">${badges.map(b => `<span class="mini-tag mini-tag-accent">${this.utils.escapeHtml(b)}</span>`).join('')}</div>` : ''}
                                            </div>
                                        </div>
                                    </td>
                                    <td>
                                        <div style="font-weight: 700; white-space: nowrap;">
                                            ${this.utils.escapeHtml(p.price)} ${this.utils.escapeHtml(currency)}
                                            ${hasDiscount ? `<span class="discount-tag">-${discountPct}%</span>` : ''}
                                        </div>
                                        ${hasDiscount ? `<span class="price-compare">${this.utils.escapeHtml(this.utils.formatPriceNumber(compareVal))} ${this.utils.escapeHtml(currency)}</span>` : ''}
                                    </td>
                                    <td>${detailsHtml}</td>
                                    <td>${stockBadgeHtml}</td>
                                    <td style="white-space: nowrap;">
                                        <button class="actions-btn" title="تعديل" onclick="app.handlers.editProduct('${this.utils.escapeAttr(p.id)}')">✎</button>
                                        <button class="actions-btn" title="حذف" onclick="app.handlers.deleteProduct('${this.utils.escapeAttr(p.id)}')" style="color: var(--danger)">🗑</button>
                                    </td>
                                </tr>
                            `;
        }).join('')}
                    </tbody>
                </table>
            </div>
        `;
    },

    renderContent(container) {
        container.innerHTML = `
            <div class="header-bar fade-in">
                <h1>إدارة المقالات</h1>
                <button class="btn-primary" onclick="app.handlers.openModal()" style="width: auto; padding: 0.75rem 1.5rem;">+ مقال جديد</button>
            </div>
            <div class="content-card fade-in">
                ${this.renderArticleTable(this.state.articles)}
            </div>
        `;
    },

    renderArticleTable(articles) {
        if (articles.length === 0) return '<p style="padding: 2rem; text-align: center; color: var(--text-muted)">لا توجد مقالات حالياً</p>';

        return `
            <div class="table-scroll">
                <table>
                    <thead>
                        <tr>
                            <th>العنوان</th>
                            <th>التصنيف</th>
                            <th>الحالة</th>
                            <th>التاريخ</th>
                            <th>إجراءات</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${articles.map(art => `
                            <tr>
                                <td>${this.utils.escapeHtml(art.title)}</td>
                                <td>${this.utils.escapeHtml(art.category)}</td>
                                <td><span class="badge ${art.status === 'نشر فوري' ? 'badge-published' : 'badge-draft'}">${this.utils.escapeHtml(art.status)}</span></td>
                                <td>${new Date(art.date).toLocaleDateString('ar-EG')}</td>
                                <td>
                                    <button class="actions-btn" onclick="app.handlers.editArticle('${this.utils.escapeAttr(art.id)}')">✎</button>
                                    <button class="actions-btn" onclick="app.handlers.deleteArticle('${this.utils.escapeAttr(art.id)}')" style="color: var(--danger)">🗑</button>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
    },

    renderMedia(container) {
        container.innerHTML = `
            <div class="header-bar fade-in">
                <h1>مكتبة الوسائط</h1>
            </div>
            <div class="stats-grid fade-in">
                ${this.state.media.map(m => `
                    <div class="stat-card" style="padding: 0.5rem; position: relative;">
                        <img src="${this.utils.escapeAttr(m.url)}" class="preview-img" style="height: 150px;">
                        <div style="font-size: 0.7rem; color: var(--text-muted); margin-top: 0.5rem; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${this.utils.escapeHtml(m.name)}</div>
                        <button onclick="app.handlers.deleteMedia('${this.utils.escapeAttr(m.id)}')" style="position: absolute; top: 5px; right: 5px; background: rgba(0,0,0,0.5); border: none; color: white; border-radius: 50%; width: 20px; height: 20px; cursor: pointer;">×</button>
                    </div>
                `).join('')}
                ${this.state.media.length === 0 ? '<p>لا توجد وسائط مرفوعة</p>' : ''}
            </div>
        `;
    },

    renderUsers(container) {
        const user = app.auth && app.auth.currentUser;
        const lastSignIn = user && user.metadata && user.metadata.lastSignInTime
            ? new Date(user.metadata.lastSignInTime).toLocaleString('ar-EG')
            : '-';
        const createdAt = user && user.metadata && user.metadata.creationTime
            ? new Date(user.metadata.creationTime).toLocaleString('ar-EG')
            : '-';

        container.innerHTML = `
            <div class="header-bar fade-in">
                <h1>جلسة Firebase Authentication</h1>
            </div>
            <div class="content-card fade-in">
                <table>
                    <thead>
                        <tr>
                            <th>البريد الإلكتروني</th>
                            <th>UID</th>
                            <th>الحالة</th>
                            <th>آخر تسجيل دخول</th>
                            <th>تاريخ الإنشاء</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${user ? `
                            <tr>
                                <td>${this.utils.escapeHtml(user.email || '-')}</td>
                                <td style="font-family: monospace; font-size: 0.78rem; color: var(--text-muted);">${this.utils.escapeHtml(user.uid)}</td>
                                <td><span class="badge badge-published">${user.emailVerified ? 'موثّق' : 'نشط'}</span></td>
                                <td>${this.utils.escapeHtml(lastSignIn)}</td>
                                <td>${this.utils.escapeHtml(createdAt)}</td>
                            </tr>
                        ` : '<tr><td colspan="5" style="text-align: center; color: var(--text-muted);">لا توجد جلسة نشطة</td></tr>'}
                    </tbody>
                </table>
                <p style="padding: 1rem; font-size: 0.82rem; color: var(--text-muted); border-top: 1px solid var(--border);">
                    تتم إدارة حسابات المديرين وإعادة تعيين كلمات المرور مباشرةً من <strong>Firebase Console → Authentication → Users</strong>.
                </p>
            </div>
        `;
    },

    // Handlers
    handlers: {
        setFilter(key, value, rerenderHeading = false) {
            app.state.productFilters[key] = value;
            if (key === 'category' && value === 'phones') {
                app.state.productFilters.subcategory = 'all';
                const subSel = document.getElementById('filter-subcategory');
                if (subSel) subSel.value = 'all';
            }
            if (rerenderHeading) {
                const h1 = document.querySelector('#content-view .header-bar h1');
                if (h1) {
                    h1.textContent = value === 'accessories'
                        ? 'إدارة الإكسسوارات'
                        : (value === 'phones' ? 'إدارة الهواتف' : 'إدارة جميع المنتجات');
                }
            }
            app.updateFilteredProductsUI();
        },

        resetFilters() {
            app.state.productFilters = {
                search: '',
                category: app.state.activeView === 'accessories' ? 'accessories' : 'all',
                subcategory: 'all',
                availability: 'all',
                minPrice: '',
                maxPrice: '',
                sort: 'newest'
            };
            app.renderProducts(document.getElementById('content-view'));
        },

        exportProductsJSON() {
            try {
                const payload = {
                    store: '34 PHONE BBA',
                    exportedAt: new Date().toISOString(),
                    count: app.state.products.length,
                    products: app.state.products
                };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `34-phone-bba-products-${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            } catch (error) {
                console.error('Export failed:', error);
                alert('فشل تصدير البيانات.');
            }
        },

        setProductCategory(category) {
            const cat = category === 'accessories' ? 'accessories' : 'phones';
            document.getElementById('prod-category').value = cat;

            document.querySelectorAll('.category-tab').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-cat') === cat);
            });

            document.getElementById('phone-fields').style.display = cat === 'phones' ? 'block' : 'none';
            document.getElementById('accessory-fields').style.display = cat === 'accessories' ? 'block' : 'none';

            const nameLabel = document.getElementById('prod-name-label');
            const nameInput = document.getElementById('prod-name');
            if (cat === 'accessories') {
                nameLabel.textContent = 'اسم الإكسسوار *';
                nameInput.placeholder = 'مثلاً: شاحن Anker 20W سريع أو غطاء MagSafe';
            } else {
                nameLabel.textContent = 'اسم الهاتف *';
                nameInput.placeholder = 'مثلاً: iPhone 16 Pro Max';
            }

            if (!app.state.editingId) {
                document.getElementById('prod-modal-title').innerText =
                    cat === 'accessories' ? 'إضافة إكسسوار جديد' : 'إضافة هاتف جديد';
            }
        },

        showProdError(msg) {
            const el = document.getElementById('prod-form-error');
            if (!el) return alert(msg);
            el.textContent = msg;
            el.style.display = 'block';
            el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        },

        clearProdError() {
            const el = document.getElementById('prod-form-error');
            if (el) {
                el.textContent = '';
                el.style.display = 'none';
            }
        },

        syncStockCheckboxes() {
            const stockVal = parseInt(document.getElementById('prod-stock').value);
            const inStockEl = document.getElementById('prod-instock');
            const soldEl = document.getElementById('prod-sold');
            if (!isNaN(stockVal)) {
                if (stockVal <= 0) {
                    inStockEl.checked = false;
                } else if (!soldEl.checked) {
                    inStockEl.checked = true;
                }
            }
        },

        onInStockToggle() {
            const inStockEl = document.getElementById('prod-instock');
            const soldEl = document.getElementById('prod-sold');
            const stockEl = document.getElementById('prod-stock');
            if (inStockEl.checked) {
                soldEl.checked = false;
                if ((parseInt(stockEl.value) || 0) <= 0) stockEl.value = '1';
            } else if (!soldEl.checked) {
                stockEl.value = '0';
            }
        },

        onSoldToggle() {
            const soldEl = document.getElementById('prod-sold');
            const inStockEl = document.getElementById('prod-instock');
            if (soldEl.checked) {
                inStockEl.checked = false;
            } else if ((parseInt(document.getElementById('prod-stock').value) || 0) > 0) {
                inStockEl.checked = true;
            }
        },

        toggleCompatChip(value) {
            const input = document.getElementById('prod-compatibility');
            const items = app.utils.splitCommaList(input.value);
            const idx = items.findIndex(i => i.toLowerCase() === value.toLowerCase());
            if (idx === -1) items.push(value);
            else items.splice(idx, 1);
            input.value = items.join(', ');
            this.refreshCompatChips();
        },

        refreshCompatChips() {
            const input = document.getElementById('prod-compatibility');
            const items = app.utils.splitCommaList(input.value).map(v => v.toLowerCase());
            document.querySelectorAll('#compat-preset-chips .chip-toggle').forEach(btn => {
                const val = btn.getAttribute('data-compat').toLowerCase();
                btn.classList.toggle('selected', items.includes(val));
            });
        },

        toggleBadgeChip(value) {
            const input = document.getElementById('prod-badges');
            const items = app.utils.splitCommaList(input.value);
            const idx = items.findIndex(i => i.toLowerCase() === value.toLowerCase());
            if (idx === -1) items.push(value);
            else items.splice(idx, 1);
            input.value = items.join(', ');
            this.refreshBadgeChips();
        },

        refreshBadgeChips() {
            const input = document.getElementById('prod-badges');
            const items = app.utils.splitCommaList(input.value).map(v => v.toLowerCase());
            document.querySelectorAll('#badge-preset-chips .chip-toggle').forEach(btn => {
                const val = btn.getAttribute('data-badge').toLowerCase();
                btn.classList.toggle('selected', items.includes(val));
            });
        },

        addImageByUrl() {
            this.clearProdError();
            const input = document.getElementById('prod-image-url');
            const raw = (input.value || '').trim();
            if (!raw) return;

            const normalized = app.utils.validateAndNormalizeImageUrl(raw);
            if (!normalized) {
                this.showProdError('رابط أو مسار الصورة غير صالح. استخدم مساراً مثل ./assets/iphone.png أو رابط http/https.');
                return;
            }

            const id = 'url_' + Date.now() + Math.random().toString(36).slice(2, 6);
            app.state.tempFiles.push({
                id,
                name: raw.split('/').pop() || 'image',
                url: normalized,
                type: 'image'
            });
            input.value = '';
            this.renderMediaPreviews('prod-media-previews', app.state.tempFiles, 'tempFiles');
        },

        openProdModal(defaultCategory) {
            const cat = defaultCategory || (app.state.activeView === 'accessories' ? 'accessories' : 'phones');
            app.state.editingId = null;
            app.state.tempFiles = [];
            app.state.tempOrderFiles = [];
            this.clearProdError();

            document.getElementById('prod-name').value = '';
            document.getElementById('prod-brand').value = cat === 'phones' ? 'Apple' : '';
            document.getElementById('prod-description').value = '';
            document.getElementById('prod-price').value = '';
            document.getElementById('prod-currency').value = 'DZD';
            document.getElementById('prod-compare-price').value = '';
            document.getElementById('prod-storage').value = '';
            document.getElementById('prod-ram').value = '';
            document.getElementById('prod-color').value = '';
            document.getElementById('prod-battery').value = '';
            document.getElementById('prod-subcategory').value = 'chargers';
            document.getElementById('prod-compatibility').value = '';
            document.getElementById('prod-badges').value = cat === 'accessories' ? 'Original, New' : '';
            document.getElementById('prod-stock').value = '1';
            document.getElementById('prod-condition').value = 'New';
            document.getElementById('prod-instock').checked = true;
            document.getElementById('prod-sold').checked = false;
            document.getElementById('prod-image-url').value = '';
            document.getElementById('prod-media-previews').innerHTML = '';
            document.getElementById('order-media-previews').innerHTML = '';

            this.setProductCategory(cat);
            this.refreshCompatChips();
            this.refreshBadgeChips();
            document.getElementById('product-modal').style.display = 'flex';
        },

        closeProdModal() {
            document.getElementById('product-modal').style.display = 'none';
            this.clearProdError();
        },

        async handleProdFiles(event) {
            const files = event.target.files;
            app.state.tempFiles = app.state.tempFiles || [];

            for (let file of files) {
                try {
                    const fileSizeMB = app.utils.getFileSizeMB(file);
                    console.log(`📁 حجم الملف الأصلي: ${fileSizeMB.toFixed(2)} MB`);

                    if (fileSizeMB > 10) {
                        alert(`الملف "${file.name}" كبير جداً (${fileSizeMB.toFixed(2)} MB). الحد الأقصى هو 10 MB.`);
                        continue;
                    }

                    let url;
                    if (fileSizeMB > 1) {
                        console.log('🔄 جاري ضغط الصورة...');
                        url = await app.utils.compressImage(file, 3, 0.85, 2048);
                        const compressedSizeMB = url.length / (1024 * 1024);
                        console.log(`✅ تم الضغط! الحجم الجديد: ${compressedSizeMB.toFixed(2)} MB`);
                    } else {
                        const reader = new FileReader();
                        url = await new Promise((resolve) => {
                            reader.onload = (e) => resolve(e.target.result);
                            reader.readAsDataURL(file);
                        });
                    }

                    const id = Date.now() + Math.random();
                    app.state.tempFiles.push({ name: file.name, url: url, id: id, type: 'image' });
                    app.handlers.renderMediaPreviews('prod-media-previews', app.state.tempFiles, 'tempFiles');
                } catch (error) {
                    console.error('خطأ في معالجة الملف:', error);
                    alert(`فشل رفع الملف "${file.name}": ${error.message}`);
                }
            }
            event.target.value = '';
        },

        async handleOrderFiles(event) {
            const files = event.target.files;
            app.state.tempOrderFiles = app.state.tempOrderFiles || [];

            for (let file of files) {
                try {
                    const fileSizeMB = app.utils.getFileSizeMB(file);
                    const isVideo = file.type.startsWith('video');
                    const maxSize = isVideo ? 20 : 10;

                    if (fileSizeMB > maxSize) {
                        alert(`الملف "${file.name}" كبير جداً (${fileSizeMB.toFixed(2)} MB). الحد الأقصى ${isVideo ? 'للفيديو' : 'للصور'} هو ${maxSize} MB.`);
                        continue;
                    }

                    let url;
                    if (!isVideo && fileSizeMB > 1) {
                        url = await app.utils.compressImage(file, 3, 0.85, 2048);
                    } else {
                        const reader = new FileReader();
                        url = await new Promise((resolve) => {
                            reader.onload = (e) => resolve(e.target.result);
                            reader.readAsDataURL(file);
                        });
                    }

                    const id = 'order_' + Date.now() + Math.random();
                    const type = isVideo ? 'video' : 'image';
                    app.state.tempOrderFiles.push({ name: file.name, url: url, id: id, type: type });
                    app.handlers.renderMediaPreviews('order-media-previews', app.state.tempOrderFiles, 'tempOrderFiles');
                } catch (error) {
                    console.error('خطأ في معالجة الملف:', error);
                    alert(`فشل رفع الملف "${file.name}": ${error.message}`);
                }
            }
            event.target.value = '';
        },

        renderMediaPreviews(containerId, mediaArray, stateKey) {
            const container = document.getElementById(containerId);
            container.innerHTML = mediaArray.map(m => {
                let sourceTag = 'مرفوع';
                if (m.url && (m.url.startsWith('./assets/') || m.url.startsWith('assets/'))) sourceTag = 'assets/';
                else if (m.url && /^https?:\/\//i.test(m.url)) sourceTag = 'URL';
                return `
                    <div class="preview-item">
                        ${m.type === 'video' ?
                        '<div class="video-preview-placeholder"><span style="font-size: 2rem;">🎥</span></div>' :
                        `<img src="${app.utils.escapeAttr(m.url)}" class="preview-img" onerror="this.style.opacity='0.3'">`}
                        <span class="preview-source-tag">${sourceTag}</span>
                        <div class="remove-btn" onclick="app.handlers.removeMedia('${app.utils.escapeAttr(m.id)}', '${stateKey}', '${containerId}')">×</div>
                    </div>
                `;
            }).join('');
        },

        removeMedia(id, stateKey, containerId) {
            app.state[stateKey] = app.state[stateKey].filter(m => m.id !== id && String(m.id) !== String(id));
            app.handlers.renderMediaPreviews(containerId, app.state[stateKey], stateKey);
        },

        async saveProduct() {
            this.clearProdError();
            // Strict Firebase Auth check before any Firestore write
            const user = app.requireAuth('حفظ المنتج');
            if (!user) return;

            try {
                const category = document.getElementById('prod-category').value === 'accessories' ? 'accessories' : 'phones';
                const name = document.getElementById('prod-name').value.trim();
                const brand = document.getElementById('prod-brand').value.trim();
                const description = document.getElementById('prod-description').value.trim();
                const rawPrice = document.getElementById('prod-price').value.trim();
                const currency = document.getElementById('prod-currency').value || 'DZD';
                const rawCompare = document.getElementById('prod-compare-price').value.trim();
                const color = document.getElementById('prod-color').value.trim();
                const condition = document.getElementById('prod-condition').value || 'New';
                const rawStock = parseInt(document.getElementById('prod-stock').value);
                const stock = isNaN(rawStock) || rawStock < 0 ? 0 : rawStock;
                const sold = Boolean(document.getElementById('prod-sold').checked);
                const inStockCheckbox = Boolean(document.getElementById('prod-instock').checked);
                const inStock = !sold && stock > 0 && inStockCheckbox;
                const badges = app.utils.splitCommaList(document.getElementById('prod-badges').value);

                // Validation
                if (!name) {
                    return this.showProdError('الرجاء إدخال اسم المنتج.');
                }

                const priceValue = app.utils.parsePrice(rawPrice);
                if (priceValue === null || priceValue <= 0) {
                    return this.showProdError('الرجاء إدخال ثمن صالح أكبر من صفر (مثلاً: 4500 أو 4,500).');
                }

                let compareAtPriceValue = null;
                let compareAtPrice = null;
                if (rawCompare) {
                    compareAtPriceValue = app.utils.parsePrice(rawCompare);
                    if (compareAtPriceValue === null || compareAtPriceValue <= 0) {
                        return this.showProdError('السعر القديم غير صالح.');
                    }
                    if (compareAtPriceValue <= priceValue) {
                        return this.showProdError('السعر القديم يجب أن يكون أكبر من الثمن الحالي لإظهار الخصم.');
                    }
                    compareAtPrice = app.utils.formatPriceNumber(compareAtPriceValue);
                }

                const normalizeMedia = (m) => {
                    const cleanUrl = (m.url || '').startsWith('../assets') ? m.url.replace('../assets', './assets') : (m.url || '');
                    return {
                        id: m.id && String(m.id).length > 5 ? String(m.id) : Math.random().toString(36).substr(2, 9),
                        url: cleanUrl,
                        type: m.type || (cleanUrl.match(/\.(mp4|webm|ogg|mov)$|video/i) ? 'video' : 'image')
                    };
                };

                const normalizedMedia = app.state.tempFiles.map(normalizeMedia).filter(m => m.url);
                const normalizedOrderMedia = app.state.tempOrderFiles.map(normalizeMedia).filter(m => m.url);

                const existing = app.state.editingId
                    ? (app.state.products.find(p => p.id === app.state.editingId) || app.state.hardcodedProducts[app.state.editingId] || {})
                    : {};

                const formattedPrice = app.utils.formatPriceNumber(priceValue);

                const product = {
                    category,
                    name,
                    brand: brand || (category === 'phones' ? 'Other' : ''),
                    description,
                    price: formattedPrice,
                    priceValue,
                    currency,
                    compareAtPrice,
                    compareAtPriceValue,
                    color,
                    condition,
                    stock,
                    quantity: stock,
                    inStock,
                    sold,
                    badges,
                    media: normalizedMedia,
                    images: normalizedMedia.filter(m => m.type !== 'video').map(m => m.url),
                    orderMedia: normalizedOrderMedia,
                    date: existing.date || new Date().toISOString()
                };

                if (category === 'phones') {
                    product.storage = document.getElementById('prod-storage').value.trim();
                    product.ram = document.getElementById('prod-ram').value.trim();
                    product.battery = String(document.getElementById('prod-battery').value || '').replace('%', '').trim();
                } else {
                    const subcategory = document.getElementById('prod-subcategory').value || 'other';
                    const compatibility = app.utils.splitCommaList(document.getElementById('prod-compatibility').value);
                    product.subcategory = subcategory;
                    product.compatibility = compatibility;
                    // Keep phone fields clean/empty strings for compatibility with older templates
                    product.storage = '';
                    product.ram = '';
                    product.battery = '';
                }

                const saveBtn = document.getElementById('save-prod-btn');
                saveBtn.disabled = true;
                saveBtn.textContent = 'جاري الحفظ...';

                try {
                    console.info(`[Firestore] Saving product (${category}) as ${user.email || user.uid}`);
                    if (app.state.editingId) {
                        await app.db.collection('products').doc(app.state.editingId).set(product);
                    } else {
                        await app.db.collection('products').add(product);
                    }
                } finally {
                    saveBtn.disabled = false;
                    saveBtn.textContent = 'حفظ المنتج';
                }

                this.closeProdModal();
                app.state.productFilters.category = category;
                app.router(category === 'accessories' ? 'accessories' : 'products', { category });
            } catch (error) {
                console.error("Error saving product:", error.code || '', error);
                if (error && error.code === 'permission-denied') {
                    this.showProdError("رفضت قواعد Firestore الحفظ (permission-denied). تأكد من تفعيل تسجيل الدخول والتحقق من قاعدة request.auth != null.");
                } else if (error && error.code === 'unauthenticated') {
                    this.showProdError("انتهت جلسة Firebase Auth. يرجى تسجيل الدخول من جديد ثم إعادة المحاولة.");
                } else {
                    this.showProdError("حدث خطأ أثناء الحفظ. قد يكون حجم الصور المرفقة كبيراً جداً أو الاتصال غير متوفر.");
                }
            }
        },

        editProduct(id) {
            let p = app.state.products.find(prod => prod.id === id);
            if (!p) p = app.state.hardcodedProducts[id];
            if (!p) return;

            this.clearProdError();
            app.state.editingId = id;
            const cat = app.utils.getCategory(p);
            const isSold = app.utils.isSold(p);
            const stock = app.utils.getStock(p);
            const inStock = app.utils.isInStock(p);

            const ensureIds = (m, prefix) => {
                const url = typeof m === 'string' ? m : m.url;
                return {
                    id: (typeof m === 'object' && m.id) ? m.id : (prefix + Math.random().toString(36).substr(2, 5)),
                    url,
                    type: (typeof m === 'object' && m.type) ? m.type : (url.match(/\.(mp4|webm|ogg|mov)$|video/i) ? 'video' : 'image')
                };
            };

            const sourceMedia = (p.media && p.media.length > 0) ? p.media : (p.images || []);
            app.state.tempFiles = [...sourceMedia].map(m => ensureIds(m, 'm'));
            app.state.tempOrderFiles = [...(p.orderMedia || [])].map(m => ensureIds(m, 'o'));

            document.getElementById('prod-modal-title').innerText =
                cat === 'accessories' ? 'تعديل بيانات الإكسسوار' : 'تعديل بيانات الهاتف';
            document.getElementById('prod-name').value = p.name || '';
            document.getElementById('prod-brand').value = p.brand || '';
            document.getElementById('prod-description').value = p.description || '';
            document.getElementById('prod-price').value = p.price || '';
            document.getElementById('prod-currency').value = p.currency || 'DZD';
            document.getElementById('prod-compare-price').value = p.compareAtPrice || '';
            document.getElementById('prod-storage').value = p.storage || '';
            document.getElementById('prod-ram').value = p.ram || '';
            document.getElementById('prod-color').value = p.color || '';
            document.getElementById('prod-battery').value = String(p.battery || '').replace('%', '');
            document.getElementById('prod-subcategory').value = p.subcategory || 'chargers';
            document.getElementById('prod-compatibility').value = app.utils.getCompatibilityList(p).join(', ');
            document.getElementById('prod-badges').value = app.utils.getBadgesList(p).join(', ');
            document.getElementById('prod-stock').value = stock;
            document.getElementById('prod-condition').value = p.condition || 'New';
            document.getElementById('prod-instock').checked = inStock;
            document.getElementById('prod-sold').checked = isSold;
            document.getElementById('prod-image-url').value = '';

            this.setProductCategory(cat);
            this.refreshCompatChips();
            this.refreshBadgeChips();

            app.handlers.renderMediaPreviews('prod-media-previews', app.state.tempFiles, 'tempFiles');
            app.handlers.renderMediaPreviews('order-media-previews', app.state.tempOrderFiles, 'tempOrderFiles');

            document.getElementById('product-modal').style.display = 'flex';
        },

        async deleteProduct(id) {
            if (!app.requireAuth('حذف المنتج')) return;

            const p = app.state.products.find(item => item.id === id);
            const isAcc = p && app.utils.getCategory(p) === 'accessories';
            const label = isAcc ? 'هذا الإكسسوار' : 'هذا الهاتف';
            if (confirm(`هل أنت متأكد من حذف ${label} من القائمة؟`)) {
                try {
                    await app.db.collection('products').doc(id).delete();
                    if (document.getElementById('products-table-wrapper')) {
                        app.updateFilteredProductsUI();
                    } else {
                        app.router(app.state.activeView);
                    }
                } catch (error) {
                    console.error('Error deleting product:', error.code || '', error);
                    alert(error && error.code === 'permission-denied'
                        ? 'رفضت قواعد Firestore الحذف (permission-denied). تأكد من تسجيل الدخول بحساب الإدارة.'
                        : 'حدث خطأ أثناء حذف المنتج.');
                }
            }
        },

        showLoginError(msg) {
            const errorEl = document.getElementById('login-error');
            if (!errorEl) return;
            errorEl.textContent = msg;
            errorEl.style.display = 'block';
        },

        clearLoginError() {
            const errorEl = document.getElementById('login-error');
            if (!errorEl) return;
            errorEl.textContent = '';
            errorEl.style.display = 'none';
        },

        getAuthErrorMessage(error) {
            const code = error && error.code ? error.code : '';
            const messages = {
                'auth/invalid-credential': 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
                'auth/wrong-password': 'كلمة المرور غير صحيحة.',
                'auth/user-not-found': 'لا يوجد حساب مسجّل بهذا البريد الإلكتروني.',
                'auth/invalid-email': 'صيغة البريد الإلكتروني غير صحيحة.',
                'auth/missing-password': 'الرجاء إدخال كلمة المرور.',
                'auth/user-disabled': 'تم تعطيل هذا الحساب من إعدادات Firebase Authentication.',
                'auth/too-many-requests': 'تم حظر المحاولات مؤقتاً بسبب كثرة المحاولات الفاشلة. يرجى المحاولة لاحقاً.',
                'auth/network-request-failed': 'تعذّر الاتصال بخدمة Firebase. تحقق من اتصال الإنترنت وأعد المحاولة.',
                'auth/operation-not-allowed': 'تسجيل الدخول عبر البريد الإلكتروني وكلمة المرور غير مفعّل في Firebase Console.'
            };
            if (messages[code]) return messages[code];
            return `فشل تسجيل الدخول${code ? ' (' + code + ')' : ''}. يرجى المحاولة مرة أخرى.`;
        },

        async login(event) {
            if (event && typeof event.preventDefault === 'function') {
                event.preventDefault();
            }
            this.clearLoginError();

            const emailEl = document.getElementById('login-email');
            const passEl = document.getElementById('password');
            const loginBtn = document.getElementById('login-btn');
            const email = (emailEl ? emailEl.value : '').trim();
            const pass = passEl ? passEl.value : '';

            if (!email || !pass) {
                this.showLoginError('الرجاء إدخال البريد الإلكتروني وكلمة المرور.');
                return;
            }

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                this.showLoginError('صيغة البريد الإلكتروني غير صحيحة.');
                return;
            }

            if (!app.auth) {
                this.showLoginError('خدمة Firebase Authentication غير مهيّأة.');
                return;
            }

            if (loginBtn) {
                loginBtn.disabled = true;
                loginBtn.textContent = 'جاري تسجيل الدخول...';
            }

            try {
                // Real Firebase Email/Password sign-in; onAuthStateChanged opens the dashboard
                const cred = await app.auth.signInWithEmailAndPassword(email, pass);
                console.info('[Firebase Auth] Sign-in succeeded:', cred.user.email, '| UID:', cred.user.uid);
                if (passEl) passEl.value = '';
            } catch (error) {
                console.error('[Firebase Auth] Sign-in error:', error.code || '', error.message || error);
                this.showLoginError(this.getAuthErrorMessage(error));
            } finally {
                if (loginBtn) {
                    loginBtn.disabled = false;
                    loginBtn.textContent = 'دخول';
                }
            }
        },

        async logout() {
            try {
                if (app.auth) {
                    await app.auth.signOut();
                }
                console.info('[Firebase Auth] Signed out successfully.');
            } catch (error) {
                console.error('[Firebase Auth] Sign-out error:', error.code || '', error);
                alert('حدث خطأ أثناء تسجيل الخروج.');
            } finally {
                app.state.currentUser = null;
                app.stopCloudSync();
                app.clearLegacySessionKeys();
                app.showAuth();
            }
        },

        openModal() {
            app.state.editingId = null;
            app.state.tempFiles = [];
            document.getElementById('modal-title').innerText = 'إنشاء مقال جديد';
            document.getElementById('art-title').value = '';
            document.getElementById('art-content').innerHTML = '';
            document.getElementById('art-publish-date').value = '';
            document.getElementById('media-previews').innerHTML = '';
            document.getElementById('editor-modal').style.display = 'flex';
        },

        closeModal() {
            document.getElementById('editor-modal').style.display = 'none';
        },

        async handleFiles(event) {
            const files = event.target.files;
            app.state.tempFiles = app.state.tempFiles || [];

            for (let file of files) {
                try {
                    const fileSizeMB = app.utils.getFileSizeMB(file);
                    if (fileSizeMB > 10) {
                        alert(`الملف "${file.name}" كبير جداً (${fileSizeMB.toFixed(2)} MB). الحد الأقصى هو 10 MB.`);
                        continue;
                    }

                    let url;
                    if (fileSizeMB > 1) {
                        url = await app.utils.compressImage(file, 3, 0.85, 2048);
                    } else {
                        const reader = new FileReader();
                        url = await new Promise((resolve) => {
                            reader.onload = (e) => resolve(e.target.result);
                            reader.readAsDataURL(file);
                        });
                    }

                    const id = Date.now() + Math.random();
                    app.state.tempFiles.push({ name: file.name, url: url, id: id, type: 'image' });
                    app.handlers.renderMediaPreviews('media-previews', app.state.tempFiles, 'tempFiles');
                } catch (error) {
                    console.error('خطأ في معالجة الملف:', error);
                    alert(`فشل رفع الملف "${file.name}": ${error.message}`);
                }
            }
            event.target.value = '';
        },

        async saveArticle() {
            if (!app.requireAuth('حفظ المقال')) return;
            try {
                const title = document.getElementById('art-title').value;
                const category = document.getElementById('art-category').value;
                const content = document.getElementById('art-content').innerHTML;
                const publishDate = document.getElementById('art-publish-date').value;

                if (!title) return alert('الرجاء إدخال عنوان');

                const article = {
                    title,
                    category,
                    content,
                    status: publishDate ? 'مجدول' : 'نشر فوري',
                    date: publishDate || new Date().toISOString(),
                    media: [...app.state.tempFiles]
                };

                if (app.state.editingId) {
                    await app.db.collection('articles').doc(app.state.editingId).set(article);
                } else {
                    await app.db.collection('articles').add(article);
                }

                this.closeModal();
                app.router(app.state.activeView);
            } catch (error) {
                console.error("Error saving article:", error.code || '', error);
                alert(error && error.code === 'permission-denied'
                    ? 'رفضت قواعد Firestore حفظ المقال (permission-denied). تأكد من تسجيل الدخول بحساب الإدارة.'
                    : "حدث خطأ أثناء حفظ المقال. قد يكون حجم الصور المرفقة كبيراً جداً.");
            }
        },

        editArticle(id) {
            const art = app.state.articles.find(a => a.id === id);
            if (!art) return;

            app.state.editingId = id;
            app.state.tempFiles = art.media || [];

            document.getElementById('modal-title').innerText = 'تعديل المقال';
            document.getElementById('art-title').value = art.title;
            document.getElementById('art-category').value = art.category;
            document.getElementById('art-content').innerHTML = art.content;
            document.getElementById('art-publish-date').value = art.status === 'مجدول' ? art.date : '';

            app.handlers.renderMediaPreviews('media-previews', app.state.tempFiles, 'tempFiles');
            document.getElementById('editor-modal').style.display = 'flex';
        },

        async deleteArticle(id) {
            if (!app.requireAuth('حذف المقال')) return;
            if (confirm('هل أنت متأكد من حذف هذا المقال؟')) {
                try {
                    await app.db.collection('articles').doc(id).delete();
                    app.router(app.state.activeView);
                } catch (error) {
                    console.error("Error deleting article:", error.code || '', error);
                    alert(error && error.code === 'permission-denied'
                        ? 'رفضت قواعد Firestore حذف المقال (permission-denied). تأكد من تسجيل الدخول بحساب الإدارة.'
                        : "حدث خطأ أثناء حذف المقال.");
                }
            }
        },

        deleteMedia(id) {
            app.state.media = app.state.media.filter(m => m.id.toString() !== id.toString());
            localStorage.setItem('cms_media', JSON.stringify(app.state.media));
            app.router('media');
        }
    },

    // Utils
    utils: {
        getCategory(p) {
            return p && p.category === 'accessories' ? 'accessories' : 'phones';
        },

        getStock(p) {
            if (!p) return 0;
            if (p.stock !== undefined && p.stock !== null && p.stock !== '') {
                const n = parseInt(p.stock);
                return isNaN(n) || n < 0 ? 0 : n;
            }
            if (p.quantity !== undefined && p.quantity !== null && p.quantity !== '') {
                const n = parseInt(p.quantity);
                return isNaN(n) || n < 0 ? 0 : n;
            }
            return 0;
        },

        isSold(p) {
            return Boolean(p && (p.sold === true || p.sold === 'true'));
        },

        isInStock(p) {
            if (!p || this.isSold(p)) return false;
            if (typeof p.inStock === 'boolean') return p.inStock && this.getStock(p) > 0;
            return this.getStock(p) > 0;
        },

        getCompatibilityList(p) {
            if (!p || !p.compatibility) return [];
            if (Array.isArray(p.compatibility)) return p.compatibility.map(v => String(v).trim()).filter(Boolean);
            return this.splitCommaList(String(p.compatibility));
        },

        getBadgesList(p) {
            if (!p || !p.badges) return [];
            if (Array.isArray(p.badges)) return p.badges.map(v => String(v).trim()).filter(Boolean);
            return this.splitCommaList(String(p.badges));
        },

        getPrimaryImage(p) {
            if (!p) return '';
            if (Array.isArray(p.media) && p.media[0] && p.media[0].url) return p.media[0].url;
            if (Array.isArray(p.images) && p.images[0]) return p.images[0];
            return '';
        },

        splitCommaList(str) {
            if (!str) return [];
            const seen = new Set();
            return String(str)
                .split(/[,،]+/)
                .map(s => s.trim())
                .filter(s => {
                    if (!s) return false;
                    const key = s.toLowerCase();
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
        },

        normalizeDigits(str) {
            const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
            return String(str).replace(/[٠-٩]/g, d => arabicDigits.indexOf(d));
        },

        parsePrice(raw) {
            if (raw === undefined || raw === null) return null;
            let cleaned = this.normalizeDigits(raw)
                .replace(/(DZD|DA|EUR|USD|دج|€|\$)/gi, '')
                .replace(/[\s\u00A0\u202F]+/g, '')
                .trim();

            if (!cleaned) return null;

            if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
                cleaned = cleaned.replace(/,/g, '');
            } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
                cleaned = cleaned.replace(/\./g, '').replace(',', '.');
            } else if (cleaned.includes(',') && !cleaned.includes('.')) {
                const parts = cleaned.split(',');
                if (parts.length === 2 && parts[1].length <= 2) {
                    cleaned = parts[0] + '.' + parts[1];
                } else {
                    cleaned = cleaned.replace(/,/g, '');
                }
            }

            if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
            const num = parseFloat(cleaned);
            if (!isFinite(num)) return null;
            return Math.round(num * 100) / 100;
        },

        formatPriceNumber(num) {
            if (num === null || num === undefined || isNaN(num)) return '';
            const hasDecimals = Math.abs(num - Math.round(num)) > 0.001;
            return Number(num).toLocaleString('en-US', {
                minimumFractionDigits: hasDecimals ? 2 : 0,
                maximumFractionDigits: hasDecimals ? 2 : 0
            });
        },

        getNumericPrice(p) {
            if (!p) return 0;
            if (typeof p.priceValue === 'number' && isFinite(p.priceValue)) return p.priceValue;
            const parsed = this.parsePrice(p.price);
            return parsed !== null ? parsed : 0;
        },

        getComparePrice(p) {
            if (!p) return null;
            if (typeof p.compareAtPriceValue === 'number' && isFinite(p.compareAtPriceValue)) return p.compareAtPriceValue;
            if (p.compareAtPrice) return this.parsePrice(p.compareAtPrice);
            return null;
        },

        getCurrencyLabel(currency) {
            if (currency === 'EUR') return '€';
            if (currency === 'USD') return '$';
            return 'دج';
        },

        validateAndNormalizeImageUrl(raw) {
            if (!raw) return null;
            let url = raw.trim();
            if (/^javascript:/i.test(url) || /^vbscript:/i.test(url)) return null;
            if (url.startsWith('../assets/')) url = url.replace('../assets/', './assets/');
            if (url.startsWith('assets/')) url = './' + url;
            if (
                url.startsWith('./assets/') ||
                /^https?:\/\//i.test(url) ||
                /^data:image\//i.test(url)
            ) {
                return url;
            }
            return null;
        },

        escapeHtml(str) {
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        },

        escapeAttr(str) {
            return this.escapeHtml(str);
        },

        async compressImage(file, maxSizeMB = 5, quality = 0.8, maxWidth = 2048) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();

                reader.onload = (e) => {
                    const img = new Image();

                    img.onload = () => {
                        let width = img.width;
                        let height = img.height;

                        if (width > maxWidth) {
                            height = (height * maxWidth) / width;
                            width = maxWidth;
                        }

                        const canvas = document.createElement('canvas');
                        canvas.width = width;
                        canvas.height = height;

                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, width, height);

                        let compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
                        let currentQuality = quality;
                        const maxSizeBytes = maxSizeMB * 1024 * 1024;

                        while (compressedDataUrl.length > maxSizeBytes && currentQuality > 0.1) {
                            currentQuality -= 0.1;
                            compressedDataUrl = canvas.toDataURL('image/jpeg', currentQuality);
                        }

                        resolve(compressedDataUrl);
                    };

                    img.onerror = () => reject(new Error('فشل تحميل الصورة'));
                    img.src = e.target.result;
                };

                reader.onerror = () => reject(new Error('فشل قراءة الملف'));
                reader.readAsDataURL(file);
            });
        },

        getFileSizeMB(file) {
            return file.size / (1024 * 1024);
        }
    }
};

// Initialize App
app.init();
