const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const { isAdminAuth } = require('../middleware/auth');

// =============================================
// AUTH
// =============================================

router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ success: false, message: 'Username and password required' });
        }

        const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
        if (!admin) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        const isMatch = await bcrypt.compare(password, admin.password_hash);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        req.session.adminId = admin.id;
        req.session.adminUsername = admin.username;

        res.json({ success: true, message: 'Login successful', admin: { id: admin.id, username: admin.username } });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.post('/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true, message: 'Logged out' });
});

router.get('/me', isAdminAuth, (req, res) => {
    res.json({ success: true, admin: { id: req.session.adminId, username: req.session.adminUsername } });
});

// =============================================
// DASHBOARD STATS
// =============================================

router.get('/stats', isAdminAuth, (req, res) => {
    try {
        const totalUsers = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
        const activeUsers = db.prepare("SELECT COUNT(*) as c FROM users WHERE status = 'active'").get().c;
        const totalRevenue = db.prepare("SELECT COALESCE(SUM(amount), 0) as c FROM payments WHERE status = 'verified'").get().c;
        const pendingPayments = db.prepare("SELECT COUNT(*) as c FROM payments WHERE status = 'pending'").get().c;
        const totalApiCalls = db.prepare('SELECT COUNT(*) as c FROM usage_logs').get().c;
        const activePlans = db.prepare("SELECT COUNT(*) as c FROM plans WHERE is_active = 1").get().c;
        const todayRevenue = db.prepare("SELECT COALESCE(SUM(amount), 0) as c FROM payments WHERE status = 'verified' AND DATE(created_at) = DATE('now')").get().c;
        const todayApiCalls = db.prepare("SELECT COUNT(*) as c FROM usage_logs WHERE DATE(created_at) = DATE('now')").get().c;

        const revenueChart = db.prepare(`
            SELECT DATE(created_at) as date, SUM(amount) as total
            FROM payments WHERE status = 'verified' AND created_at >= DATE('now', '-7 days')
            GROUP BY DATE(created_at) ORDER BY date
        `).all();

        const usageByService = db.prepare(`
            SELECT service_type, COUNT(*) as count FROM usage_logs GROUP BY service_type
        `).all();

        const recentPayments = db.prepare(`
            SELECT p.*, u.name as user_name, u.email as user_email, pl.name as plan_name
            FROM payments p
            LEFT JOIN users u ON p.user_id = u.id
            LEFT JOIN plans pl ON p.plan_id = pl.id
            ORDER BY p.created_at DESC LIMIT 5
        `).all();

        const recentUsage = db.prepare(`
            SELECT ul.*, u.name as user_name
            FROM usage_logs ul LEFT JOIN users u ON ul.user_id = u.id
            ORDER BY ul.created_at DESC LIMIT 5
        `).all();

        res.json({
            success: true,
            stats: { totalUsers, activeUsers, totalRevenue, pendingPayments, totalApiCalls, activePlans, todayRevenue, todayApiCalls },
            revenueChart,
            usageByService,
            recentPayments,
            recentUsage
        });
    } catch (err) {
        console.error('Stats error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// USERS CRUD
// =============================================

router.get('/users', isAdminAuth, (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const search = req.query.search || '';
        const status = req.query.status || '';
        const offset = (page - 1) * limit;

        let where = 'WHERE 1=1';
        const params = [];

        if (search) {
            where += ' AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)';
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }
        if (status) {
            where += ' AND u.status = ?';
            params.push(status);
        }

        const total = db.prepare(`SELECT COUNT(*) as c FROM users u ${where}`).get(...params).c;
        const users = db.prepare(`
            SELECT u.*, p.name as plan_name
            FROM users u LEFT JOIN plans p ON u.plan_id = p.id
            ${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?
        `).all(...params, limit, offset);

        res.json({ success: true, users, total, page, limit });
    } catch (err) {
        console.error('Users error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.get('/users/:id', isAdminAuth, (req, res) => {
    try {
        const user = db.prepare(`
            SELECT u.*, p.name as plan_name
            FROM users u LEFT JOIN plans p ON u.plan_id = p.id WHERE u.id = ?
        `).get(req.params.id);

        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        const payments = db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').all(req.params.id);
        const usage = db.prepare('SELECT * FROM usage_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').all(req.params.id);

        res.json({ success: true, user, payments, usage });
    } catch (err) {
        console.error('User detail error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.put('/users/:id', isAdminAuth, (req, res) => {
    try {
        const { name, email, phone, credits, status, plan_id } = req.body;
        db.prepare(
            'UPDATE users SET name = ?, email = ?, phone = ?, credits = ?, status = ?, plan_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        ).run(name, email, phone, credits, status, plan_id || null, req.params.id);
        res.json({ success: true, message: 'User updated' });
    } catch (err) {
        console.error('User update error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.delete('/users/:id', isAdminAuth, (req, res) => {
    try {
        db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
        res.json({ success: true, message: 'User deleted' });
    } catch (err) {
        console.error('User delete error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// PLANS CRUD
// =============================================

router.get('/plans', isAdminAuth, (req, res) => {
    try {
        const plans = db.prepare('SELECT * FROM plans ORDER BY sort_order ASC').all();
        res.json({ success: true, plans });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.post('/plans', isAdminAuth, (req, res) => {
    try {
        const { name, description, price, credits, duration_days, features, is_active, sort_order } = req.body;
        const featuresJson = typeof features === 'string' ? features : JSON.stringify(features || []);
        const result = db.prepare(
            'INSERT INTO plans (name, description, price, credits, duration_days, features, is_active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(name, description, price, credits, duration_days, featuresJson, is_active !== false ? 1 : 0, sort_order || 0);
        res.json({ success: true, message: 'Plan created', id: result.lastInsertRowid });
    } catch (err) {
        console.error('Plan create error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.put('/plans/:id', isAdminAuth, (req, res) => {
    try {
        const { name, description, price, credits, duration_days, features, is_active, sort_order } = req.body;
        const featuresJson = typeof features === 'string' ? features : JSON.stringify(features || []);
        db.prepare(
            'UPDATE plans SET name = ?, description = ?, price = ?, credits = ?, duration_days = ?, features = ?, is_active = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        ).run(name, description, price, credits, duration_days, featuresJson, is_active ? 1 : 0, sort_order || 0, req.params.id);
        res.json({ success: true, message: 'Plan updated' });
    } catch (err) {
        console.error('Plan update error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.delete('/plans/:id', isAdminAuth, (req, res) => {
    try {
        db.prepare('DELETE FROM plans WHERE id = ?').run(req.params.id);
        res.json({ success: true, message: 'Plan deleted' });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// PAYMENTS
// =============================================

router.get('/payments', isAdminAuth, (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const status = req.query.status || '';
        const offset = (page - 1) * limit;

        let where = 'WHERE 1=1';
        const params = [];
        if (status) { where += ' AND p.status = ?'; params.push(status); }

        const total = db.prepare(`SELECT COUNT(*) as c FROM payments p ${where}`).get(...params).c;
        const payments = db.prepare(`
            SELECT p.*, u.name as user_name, u.email as user_email, pl.name as plan_name
            FROM payments p
            LEFT JOIN users u ON p.user_id = u.id
            LEFT JOIN plans pl ON p.plan_id = pl.id
            ${where} ORDER BY p.created_at DESC LIMIT ? OFFSET ?
        `).all(...params, limit, offset);

        res.json({ success: true, payments, total, page, limit });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.get('/payments/:id', isAdminAuth, (req, res) => {
    try {
        const payment = db.prepare(`
            SELECT p.*, u.name as user_name, u.email as user_email, pl.name as plan_name
            FROM payments p
            LEFT JOIN users u ON p.user_id = u.id
            LEFT JOIN plans pl ON p.plan_id = pl.id
            WHERE p.id = ?
        `).get(req.params.id);

        if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
        res.json({ success: true, payment });
    } catch (err) {
        console.error('Payment fetch error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.put('/payments/:id', isAdminAuth, (req, res) => {
    try {
        const { status, admin_notes } = req.body;
        if (!['verified', 'rejected'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }

        const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
        if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });

        db.prepare(
            "UPDATE payments SET status = ?, admin_notes = ?, verified_at = DATETIME('now') WHERE id = ?"
        ).run(status, admin_notes, req.params.id);

        // If verified, add credits and assign plan
        if (status === 'verified' && payment.plan_id) {
            const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(payment.plan_id);
            if (plan) {
                db.prepare(
                    "UPDATE users SET credits = credits + ?, plan_id = ?, plan_expires_at = DATETIME('now', '+' || ? || ' days'), updated_at = CURRENT_TIMESTAMP WHERE id = ?"
                ).run(plan.credits, plan.id, plan.duration_days, payment.user_id);
            }
        }

        res.json({ success: true, message: `Payment ${status}` });
    } catch (err) {
        console.error('Payment update error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.delete('/payments/:id', isAdminAuth, (req, res) => {
    try {
        db.prepare('DELETE FROM payments WHERE id = ?').run(req.params.id);
        res.json({ success: true, message: 'Payment deleted' });
    } catch (err) {
        console.error('Payment delete error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// USAGE LOGS
// =============================================

router.get('/usage', isAdminAuth, (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 30;
        const offset = (page - 1) * limit;

        const total = db.prepare('SELECT COUNT(*) as c FROM usage_logs').get().c;
        const logs = db.prepare(`
            SELECT ul.*, u.name as user_name, u.email as user_email
            FROM usage_logs ul LEFT JOIN users u ON ul.user_id = u.id
            ORDER BY ul.created_at DESC LIMIT ? OFFSET ?
        `).all(limit, offset);

        res.json({ success: true, logs, total, page, limit });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.delete('/usage/:id', isAdminAuth, (req, res) => {
    try {
        db.prepare('DELETE FROM usage_logs WHERE id = ?').run(req.params.id);
        res.json({ success: true, message: 'Usage log deleted' });
    } catch (err) {
        console.error('Usage log delete error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// SETTINGS
// =============================================

router.get('/settings', isAdminAuth, (req, res) => {
    try {
        const rows = db.prepare('SELECT * FROM settings').all();
        const settings = {};
        rows.forEach(r => { settings[r.setting_key] = r.setting_value; });
        res.json({ success: true, settings });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.put('/settings', isAdminAuth, (req, res) => {
    try {
        const updates = req.body;
        const upsert = db.prepare(
            "INSERT INTO settings (setting_key, setting_value, updated_at) VALUES (?, ?, DATETIME('now')) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = DATETIME('now')"
        );
        const updateAll = db.transaction(() => {
            for (const [key, value] of Object.entries(updates)) {
                upsert.run(key, value);
            }
        });
        updateAll();
        res.json({ success: true, message: 'Settings updated' });
    } catch (err) {
        console.error('Settings update error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.put('/change-password', isAdminAuth, async (req, res) => {
    try {
        const { current_password, new_password } = req.body;
        if (!current_password || !new_password) {
            return res.status(400).json({ success: false, message: 'Both passwords required' });
        }

        const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.session.adminId);
        if (!admin) return res.status(404).json({ success: false, message: 'Admin not found' });

        const isMatch = await bcrypt.compare(current_password, admin.password_hash);
        if (!isMatch) return res.status(400).json({ success: false, message: 'Current password incorrect' });

        const hash = await bcrypt.hash(new_password, 10);
        db.prepare('UPDATE admins SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hash, req.session.adminId);

        res.json({ success: true, message: 'Password changed' });
    } catch (err) {
        console.error('Password change error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

module.exports = router;
