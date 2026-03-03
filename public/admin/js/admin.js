// ============================================
// AI Tools Pro — Admin Dashboard JavaScript
// ============================================

const API_BASE = '/api/admin';

// ---- Global State ----
let currentPage = 'dashboard';
let plans = [];
let chartRevenue = null;
let chartUsage = null;

// ---- Initialization ----
document.addEventListener('DOMContentLoaded', () => {
    checkAuth();
    setupNavigation();
    setupLogout();
    setupMenuToggle();
    setupRefresh();
    setupFilters();
});

// ---- Auth Check ----
async function checkAuth() {
    try {
        const res = await api('/me');
        if (res.success) {
            document.getElementById('adminName').textContent = res.admin.username;
            loadPage('dashboard');
        } else {
            window.location.href = '/admin/login.html';
        }
    } catch (e) {
        window.location.href = '/admin/login.html';
    }
}

// ---- API Helper ----
async function api(endpoint, options = {}) {
    const url = API_BASE + endpoint;
    const config = {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...options,
    };
    if (options.body && typeof options.body === 'object') {
        config.body = JSON.stringify(options.body);
    }
    const res = await fetch(url, config);
    return res.json();
}

// ---- Navigation ----
function setupNavigation() {
    document.querySelectorAll('.nav-link[data-page]').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const page = link.dataset.page;
            navigateTo(page);
        });
    });
}

function navigateTo(page) {
    currentPage = page;

    // Update nav active state
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    document.querySelector(`.nav-link[data-page="${page}"]`)?.classList.add('active');

    // Show page
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(`page-${page}`)?.classList.add('active');

    // Update title
    const titles = { dashboard: 'Dashboard', users: 'Users', plans: 'Plans', payments: 'Payments', settings: 'Settings' };
    document.getElementById('pageTitle').textContent = titles[page] || page;

    // Load data
    loadPage(page);

    // Close mobile sidebar
    document.getElementById('sidebar').classList.remove('show');
}

function loadPage(page) {
    switch (page) {
        case 'dashboard': loadDashboard(); break;
        case 'users': loadUsers(); break;
        case 'plans': loadPlans(); break;
        case 'payments': loadPayments(); break;
        case 'settings': loadSettings(); break;
    }
}

// ---- Setup Functions ----
function setupLogout() {
    document.getElementById('logoutBtn').addEventListener('click', async () => {
        await api('/logout', { method: 'POST' });
        window.location.href = '/admin/login.html';
    });
}

function setupMenuToggle() {
    document.getElementById('menuToggle').addEventListener('click', () => {
        document.getElementById('sidebar').classList.toggle('show');
    });
}

function setupRefresh() {
    document.getElementById('refreshBtn').addEventListener('click', () => {
        const icon = document.querySelector('#refreshBtn i');
        icon.style.animation = 'spin 0.5s linear';
        setTimeout(() => icon.style.animation = '', 500);
        loadPage(currentPage);
    });
}

function setupFilters() {
    document.getElementById('userStatusFilter').addEventListener('change', () => loadUsers());
    document.getElementById('paymentStatusFilter').addEventListener('change', () => loadPayments());

    let userSearchTimeout;
    document.getElementById('userSearch').addEventListener('input', (e) => {
        clearTimeout(userSearchTimeout);
        userSearchTimeout = setTimeout(() => loadUsers(), 400);
    });
}

// ============================================
// DASHBOARD
// ============================================

async function loadDashboard() {
    try {
        const data = await api('/stats');
        if (!data.success) return;

        const s = data.stats;
        document.getElementById('statUsers').textContent = formatNumber(s.totalUsers);
        document.getElementById('statRevenue').textContent = 'Rs. ' + formatNumber(s.totalRevenue);
        document.getElementById('statApiCalls').textContent = formatNumber(s.totalApiCalls);
        document.getElementById('statPending').textContent = formatNumber(s.pendingPayments);

        // Pending badge
        const badge = document.getElementById('pendingBadge');
        if (s.pendingPayments > 0) {
            badge.textContent = s.pendingPayments;
            badge.style.display = 'inline-block';
        } else {
            badge.style.display = 'none';
        }

        // Revenue Chart
        renderRevenueChart(data.revenueChart);

        // Usage Chart
        renderUsageChart(data.usageByService);

        // Recent Payments
        renderRecentPayments(data.recentPayments);

    } catch (err) {
        console.error('Dashboard load error:', err);
    }
}

function renderRevenueChart(data) {
    const ctx = document.getElementById('revenueChart');
    if (!ctx) return;

    if (chartRevenue) chartRevenue.destroy();

    const labels = data.length ? data.map(d => new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) : getLast7Days();
    const values = data.length ? data.map(d => d.total) : [0, 0, 0, 0, 0, 0, 0];

    chartRevenue = new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [{
                label: 'Revenue (Rs.)',
                data: values,
                borderColor: '#7c3aed',
                backgroundColor: 'rgba(124, 58, 237, 0.08)',
                borderWidth: 2,
                fill: true,
                tension: 0.4,
                pointBackgroundColor: '#7c3aed',
                pointBorderWidth: 0,
                pointRadius: 4,
                pointHoverRadius: 6,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
            },
            scales: {
                x: {
                    grid: { color: 'rgba(255,255,255,0.04)' },
                    ticks: { color: '#64748b', font: { size: 11 } }
                },
                y: {
                    grid: { color: 'rgba(255,255,255,0.04)' },
                    ticks: { color: '#64748b', font: { size: 11 } },
                    beginAtZero: true,
                }
            }
        }
    });
}

function renderUsageChart(data) {
    const ctx = document.getElementById('usageChart');
    if (!ctx) return;

    if (chartUsage) chartUsage.destroy();

    const serviceLabels = { tts: 'Text to Speech', dialogue: 'Text to Dialogue', clone_voice: 'Clone Voice', dubbing: 'Auto Dubbing' };
    const colors = ['#7c3aed', '#3b82f6', '#22c55e', '#f59e0b'];

    const labels = data.length ? data.map(d => serviceLabels[d.service_type] || d.service_type) : Object.values(serviceLabels);
    const values = data.length ? data.map(d => d.count) : [0, 0, 0, 0];

    chartUsage = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels,
            datasets: [{
                data: values,
                backgroundColor: colors,
                borderColor: '#0f0f23',
                borderWidth: 3,
                hoverOffset: 6,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '65%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: '#94a3b8', font: { size: 11 }, padding: 15, usePointStyle: true, pointStyleWidth: 8 }
                }
            }
        }
    });
}

function renderRecentPayments(payments) {
    const tbody = document.getElementById('recentPaymentsTable');
    if (!payments.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No payments yet</td></tr>';
        return;
    }

    tbody.innerHTML = payments.map(p => `
        <tr>
            <td>${esc(p.user_name || 'Unknown')}</td>
            <td>${esc(p.plan_name || 'N/A')}</td>
            <td><strong>Rs. ${formatNumber(p.amount)}</strong></td>
            <td><span class="method-badge method-${p.method}">${p.method.replace('_', ' ')}</span></td>
            <td><span class="badge badge-${p.status}">${p.status}</span></td>
            <td>${formatDate(p.created_at)}</td>
        </tr>
    `).join('');
}

// ============================================
// USERS
// ============================================

async function loadUsers(page = 1) {
    try {
        const search = document.getElementById('userSearch').value;
        const status = document.getElementById('userStatusFilter').value;
        const data = await api(`/users?page=${page}&search=${encodeURIComponent(search)}&status=${status}`);
        if (!data.success) return;

        const tbody = document.getElementById('usersTable');
        if (!data.users.length) {
            tbody.innerHTML = '<tr><td colspan="8" class="empty-state">No users found</td></tr>';
            document.getElementById('usersPagination').innerHTML = '';
            return;
        }

        tbody.innerHTML = data.users.map(u => `
            <tr>
                <td>#${u.id}</td>
                <td><strong>${esc(u.name)}</strong></td>
                <td>${esc(u.email)}</td>
                <td>${formatNumber(u.credits)}</td>
                <td>${esc(u.plan_name || 'None')}</td>
                <td><span class="badge badge-${u.status}">${u.status}</span></td>
                <td>${formatDate(u.created_at)}</td>
                <td>
                    <button class="btn-icon edit" onclick="editUser(${u.id})" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="btn-icon delete" onclick="deleteUser(${u.id})" title="Delete"><i class="fas fa-trash"></i></button>
                </td>
            </tr>
        `).join('');

        renderPagination('usersPagination', data.total, data.page, data.limit, (p) => loadUsers(p));

    } catch (err) {
        console.error('Load users error:', err);
    }
}

async function editUser(id) {
    try {
        const data = await api(`/users/${id}`);
        if (!data.success) return;

        const u = data.user;
        document.getElementById('editUserId').value = u.id;
        document.getElementById('editUserName').value = u.name;
        document.getElementById('editUserEmail').value = u.email;
        document.getElementById('editUserPhone').value = u.phone || '';
        document.getElementById('editUserCredits').value = u.credits;
        document.getElementById('editUserStatus').value = u.status;

        // Load plans into select
        await loadPlansSelect('editUserPlan', u.plan_id);

        document.getElementById('userModalTitle').textContent = 'Edit User: ' + u.name;
        openModal('userModal');
    } catch (err) {
        toast('Error loading user', 'error');
    }
}

async function saveUser() {
    const id = document.getElementById('editUserId').value;
    const body = {
        name: document.getElementById('editUserName').value,
        email: document.getElementById('editUserEmail').value,
        phone: document.getElementById('editUserPhone').value,
        credits: parseInt(document.getElementById('editUserCredits').value) || 0,
        plan_id: document.getElementById('editUserPlan').value || null,
        status: document.getElementById('editUserStatus').value,
    };

    const data = await api(`/users/${id}`, { method: 'PUT', body });
    if (data.success) {
        toast('User updated successfully', 'success');
        closeModal('userModal');
        loadUsers();
    } else {
        toast(data.message || 'Error updating user', 'error');
    }
}

async function deleteUser(id) {
    if (!confirm('Are you sure you want to delete this user?')) return;
    const data = await api(`/users/${id}`, { method: 'DELETE' });
    if (data.success) {
        toast('User deleted', 'success');
        loadUsers();
    } else {
        toast(data.message || 'Error deleting user', 'error');
    }
}

// ============================================
// PLANS
// ============================================

async function loadPlans() {
    try {
        const data = await api('/plans');
        if (!data.success) return;
        plans = data.plans;

        const grid = document.getElementById('plansGrid');
        if (!plans.length) {
            grid.innerHTML = '<div class="empty-state">No plans created yet. Click "Add Plan" to get started.</div>';
            return;
        }

        grid.innerHTML = plans.map((p, idx) => {
            const features = parseFeatures(p.features);
            const isPopular = idx === 1; // Mark second plan as popular
            return `
                <div class="plan-card ${p.is_active ? '' : 'inactive'} ${isPopular ? 'popular' : ''}">
                    <div class="plan-card-inner">
                        <div class="plan-header">
                            <div class="plan-name">${esc(p.name)}</div>
                            ${isPopular ? '<span class="plan-badge popular">★ Popular</span>' :
                    `<span class="plan-badge ${p.is_active ? 'active' : 'inactive'}">${p.is_active ? 'Active' : 'Inactive'}</span>`}
                        </div>
                        <div class="plan-price-block">
                            <div class="plan-price"><span class="currency">Rs.</span> ${formatNumber(p.price)}</div>
                            <div class="plan-period">per ${p.duration_days} days</div>
                        </div>
                        <div class="plan-credits"><i class="fas fa-coins"></i> ${formatNumber(p.credits)} credits included</div>
                        ${p.description ? `<div class="plan-desc">${esc(p.description)}</div>` : ''}
                        <ul class="plan-features">
                            ${features.map(f => `<li><span class="check-icon"><i class="fas fa-check"></i></span> ${esc(f)}</li>`).join('')}
                        </ul>
                    </div>
                    <div class="plan-actions">
                        <button class="btn btn-sm btn-secondary" onclick="editPlan(${p.id})"><i class="fas fa-pen"></i> Edit</button>
                        <button class="btn btn-sm btn-danger" onclick="deletePlan(${p.id})"><i class="fas fa-trash"></i> Delete</button>
                    </div>
                </div>
            `;
        }).join('');

    } catch (err) {
        console.error('Load plans error:', err);
    }
}

function openPlanModal(planId = null) {
    document.getElementById('editPlanId').value = '';
    document.getElementById('editPlanName').value = '';
    document.getElementById('editPlanDesc').value = '';
    document.getElementById('editPlanPrice').value = '';
    document.getElementById('editPlanCredits').value = '';
    document.getElementById('editPlanDuration').value = '30';
    document.getElementById('editPlanSort').value = '0';
    document.getElementById('editPlanFeatures').value = '';
    document.getElementById('editPlanActive').checked = true;
    document.getElementById('planModalTitle').textContent = 'Add Plan';
    openModal('planModal');
}

function editPlan(id) {
    const p = plans.find(pl => pl.id === id);
    if (!p) return;

    document.getElementById('editPlanId').value = p.id;
    document.getElementById('editPlanName').value = p.name;
    document.getElementById('editPlanDesc').value = p.description || '';
    document.getElementById('editPlanPrice').value = p.price;
    document.getElementById('editPlanCredits').value = p.credits;
    document.getElementById('editPlanDuration').value = p.duration_days;
    document.getElementById('editPlanSort').value = p.sort_order;
    document.getElementById('editPlanActive').checked = p.is_active;

    const features = parseFeatures(p.features);
    document.getElementById('editPlanFeatures').value = features.join('\n');

    document.getElementById('planModalTitle').textContent = 'Edit Plan: ' + p.name;
    openModal('planModal');
}

async function savePlan() {
    const id = document.getElementById('editPlanId').value;
    const featuresText = document.getElementById('editPlanFeatures').value;
    const features = featuresText.split('\n').map(f => f.trim()).filter(f => f);

    const body = {
        name: document.getElementById('editPlanName').value,
        description: document.getElementById('editPlanDesc').value,
        price: parseFloat(document.getElementById('editPlanPrice').value) || 0,
        credits: parseInt(document.getElementById('editPlanCredits').value) || 0,
        duration_days: parseInt(document.getElementById('editPlanDuration').value) || 30,
        sort_order: parseInt(document.getElementById('editPlanSort').value) || 0,
        features: features,
        is_active: document.getElementById('editPlanActive').checked,
    };

    let data;
    if (id) {
        data = await api(`/plans/${id}`, { method: 'PUT', body });
    } else {
        data = await api('/plans', { method: 'POST', body });
    }

    if (data.success) {
        toast(id ? 'Plan updated' : 'Plan created', 'success');
        closeModal('planModal');
        loadPlans();
    } else {
        toast(data.message || 'Error saving plan', 'error');
    }
}

async function deletePlan(id) {
    if (!confirm('Delete this plan? Users on this plan will lose it.')) return;
    const data = await api(`/plans/${id}`, { method: 'DELETE' });
    if (data.success) {
        toast('Plan deleted', 'success');
        loadPlans();
    } else {
        toast(data.message || 'Error', 'error');
    }
}

// ============================================
// PAYMENTS
// ============================================

async function loadPayments(page = 1) {
    try {
        const status = document.getElementById('paymentStatusFilter').value;
        const data = await api(`/payments?page=${page}&status=${status}`);
        if (!data.success) return;

        const tbody = document.getElementById('paymentsTable');
        if (!data.payments.length) {
            tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No payments found</td></tr>';
            document.getElementById('paymentsPagination').innerHTML = '';
            return;
        }

        tbody.innerHTML = data.payments.map(p => `
            <tr>
                <td>#${p.id}</td>
                <td>${esc(p.user_name || 'Unknown')}</td>
                <td>${esc(p.plan_name || 'N/A')}</td>
                <td><strong>Rs. ${formatNumber(p.amount)}</strong></td>
                <td><span class="method-badge method-${p.method}">${p.method.replace('_', ' ')}</span></td>
                <td>${esc(p.transaction_id || '-')}</td>
                <td>
                    ${p.proof_image ? `<a href="${p.proof_image}" target="_blank" title="View Proof"><img src="${p.proof_image}" alt="Proof" style="width: 40px; height: 40px; object-fit: cover; border-radius: 4px;"></a>` : '<span class="text-muted">-</span>'}
                </td>
                <td><span class="badge badge-${p.status}">${p.status}</span></td>
                <td>${formatDate(p.created_at)}</td>
                <td>
                    ${p.status === 'pending' ? `
                        <button class="btn-icon verify" onclick="openPaymentAction(${p.id})" title="Verify/Reject">
                            <i class="fas fa-gavel"></i>
                        </button>
                    ` : ''}
                </td>
            </tr>
        `).join('');

        renderPagination('paymentsPagination', data.total, data.page, data.limit, (p) => loadPayments(p));

    } catch (err) {
        console.error('Load payments error:', err);
    }
}

async function openPaymentAction(id) {
    document.getElementById('paymentActionId').value = id;
    document.getElementById('paymentNotes').value = '';

    document.getElementById('paymentDetail').innerHTML = 'Loading payment details...';
    openModal('paymentModal');

    // Fetch full payment details to show the proof image accurately
    const res = await api(`/payments/${id}`);
    if (res.success && res.payment) {
        const p = res.payment;
        document.getElementById('paymentDetail').innerHTML = `
            <strong>User:</strong> ${esc(p.user_name)} (${esc(p.user_email)})<br>
            <strong>Plan:</strong> ${esc(p.plan_name || 'N/A')}<br>
            <strong>Amount:</strong> Rs. ${formatNumber(p.amount)}<br>
            <strong>Method:</strong> ${p.method.replace('_', ' ')}<br>
            <strong>Transaction ID:</strong> ${esc(p.transaction_id || '-')}<br>
            <strong>Sender Account:</strong> ${esc(p.sender_account || '-')}<br>
            <strong>Status:</strong> <span class="badge badge-${p.status}">${p.status}</span><br>
            ${p.proof_image ? `<strong>Proof Screenshot:</strong><br><a href="${p.proof_image}" target="_blank"><img src="${p.proof_image}" alt="Proof" style="max-width: 100%; max-height: 200px; margin-top: 10px; border-radius: 4px; border: 1px solid var(--border);"></a>` : ''}
        `;
    } else {
        document.getElementById('paymentDetail').innerHTML = 'Failed to load details.';
    }
}

async function processPayment(status) {
    const id = document.getElementById('paymentActionId').value;
    const admin_notes = document.getElementById('paymentNotes').value;

    const data = await api(`/payments/${id}`, {
        method: 'PUT',
        body: { status, admin_notes }
    });

    if (data.success) {
        toast(`Payment ${status}`, status === 'verified' ? 'success' : 'info');
        closeModal('paymentModal');
        loadPayments();
        loadDashboard(); // Refresh stats
    } else {
        toast(data.message || 'Error', 'error');
    }
}

// ============================================
// SETTINGS
// ============================================

const settingsMap = {
    settingApiKey: 'ai33_api_key',
    settingApiBase: 'ai33_api_base',
    settingSiteName: 'site_name',
    settingCurrency: 'currency',
    settingCurrencySymbol: 'currency_symbol',
    settingJazzcashAccount: 'jazzcash_account',
    settingJazzcashName: 'jazzcash_name',
    settingEasypaisaAccount: 'easypaisa_account',
    settingEasypaisaName: 'easypaisa_name',
    settingBankName: 'bank_name',
    settingBankAccountNumber: 'bank_account_number',
    settingBankAccountTitle: 'bank_account_title',
};

async function loadSettings() {
    try {
        const data = await api('/settings');
        if (!data.success) return;

        for (const [elemId, key] of Object.entries(settingsMap)) {
            const el = document.getElementById(elemId);
            if (el && data.settings[key] !== undefined) {
                el.value = data.settings[key];
            }
        }
    } catch (err) {
        console.error('Load settings error:', err);
    }
}

async function saveSettings() {
    const updates = {};
    for (const [elemId, key] of Object.entries(settingsMap)) {
        const el = document.getElementById(elemId);
        if (el) updates[key] = el.value;
    }

    const data = await api('/settings', { method: 'PUT', body: updates });
    if (data.success) {
        toast('Settings saved successfully', 'success');
    } else {
        toast(data.message || 'Error saving settings', 'error');
    }
}

async function changePassword() {
    const current = document.getElementById('currentPassword').value;
    const newPass = document.getElementById('newPassword').value;

    if (!current || !newPass) {
        toast('Please fill both password fields', 'error');
        return;
    }

    if (newPass.length < 6) {
        toast('New password must be at least 6 characters', 'error');
        return;
    }

    const data = await api('/change-password', {
        method: 'PUT',
        body: { current_password: current, new_password: newPass }
    });

    if (data.success) {
        toast('Password changed successfully', 'success');
        document.getElementById('currentPassword').value = '';
        document.getElementById('newPassword').value = '';
    } else {
        toast(data.message || 'Error changing password', 'error');
    }
}

function togglePasswordField(id) {
    const el = document.getElementById(id);
    el.type = el.type === 'password' ? 'text' : 'password';
}

// ============================================
// HELPERS
// ============================================

async function loadPlansSelect(selectId, selectedId = null) {
    if (!plans.length) {
        const data = await api('/plans');
        if (data.success) plans = data.plans;
    }

    const select = document.getElementById(selectId);
    select.innerHTML = '<option value="">No Plan</option>' +
        plans.map(p => `<option value="${p.id}" ${p.id == selectedId ? 'selected' : ''}>${p.name} (Rs. ${p.price})</option>`).join('');
}

function openModal(id) { document.getElementById(id).classList.add('show'); }
function closeModal(id) { document.getElementById(id).classList.remove('show'); }

// Close modal on overlay click
document.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-overlay')) {
        e.target.classList.remove('show');
    }
});

// Close modal on Escape
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.show').forEach(m => m.classList.remove('show'));
    }
});

function toast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    const t = document.createElement('div');
    t.className = `toast toast-${type}`;
    const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle' };
    t.innerHTML = `<i class="fas ${icons[type] || icons.info}"></i> ${esc(message)}`;
    container.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateX(50px)'; setTimeout(() => t.remove(), 300); }, 3000);
}

function formatNumber(n) {
    return Number(n || 0).toLocaleString();
}

function formatDate(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function esc(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function parseFeatures(features) {
    if (!features) return [];
    if (typeof features === 'string') {
        try { return JSON.parse(features); } catch { return []; }
    }
    return Array.isArray(features) ? features : [];
}

function getLast7Days() {
    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        days.push(d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    }
    return days;
}

function renderPagination(containerId, total, currentPage, limit, callback) {
    const container = document.getElementById(containerId);
    const pages = Math.ceil(total / limit);
    if (pages <= 1) { container.innerHTML = ''; return; }

    let html = `<button ${currentPage <= 1 ? 'disabled' : ''} onclick="void(0)">‹ Prev</button>`;
    for (let i = 1; i <= pages && i <= 10; i++) {
        html += `<button class="${i === currentPage ? 'active' : ''}" onclick="void(0)">${i}</button>`;
    }
    html += `<button ${currentPage >= pages ? 'disabled' : ''} onclick="void(0)">Next ›</button>`;
    container.innerHTML = html;

    container.querySelectorAll('button').forEach(btn => {
        btn.addEventListener('click', () => {
            const text = btn.textContent.trim();
            if (text === '‹ Prev') callback(currentPage - 1);
            else if (text === 'Next ›') callback(currentPage + 1);
            else callback(parseInt(text));
        });
    });
}
