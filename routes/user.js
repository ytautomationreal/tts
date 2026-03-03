const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/database');

// User auth middleware
function isUserAuth(req, res, next) {
    if (req.session && req.session.userId) return next();
    res.status(401).json({ success: false, message: 'Please login first' });
}

// =============================================
// AUTH
// =============================================

router.post('/register', async (req, res) => {
    try {
        const { name, email, phone, password } = req.body;
        if (!name || !email || !password) {
            return res.status(400).json({ success: false, message: 'Name, email and password are required' });
        }

        // Check if email already exists
        const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existing) {
            return res.status(400).json({ success: false, message: 'Email already registered' });
        }

        const hash = await bcrypt.hash(password, 10);
        const result = db.prepare(
            'INSERT INTO users (name, email, phone, password_hash, credits, status) VALUES (?, ?, ?, ?, 0, ?)'
        ).run(name, email, phone || null, hash, 'active');

        req.session.userId = result.lastInsertRowid;
        req.session.userName = name;
        req.session.userEmail = email;

        res.json({ success: true, message: 'Registration successful', user: { id: result.lastInsertRowid, name, email } });
    } catch (err) {
        console.error('Register error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Email and password required' });
        }

        const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        if (user.status === 'banned') {
            return res.status(403).json({ success: false, message: 'Account has been suspended' });
        }

        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        req.session.userId = user.id;
        req.session.userName = user.name;
        req.session.userEmail = user.email;

        res.json({ success: true, message: 'Login successful', user: { id: user.id, name: user.name, email: user.email } });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.post('/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true, message: 'Logged out' });
});

router.get('/me', isUserAuth, (req, res) => {
    const user = db.prepare(`
        SELECT u.id, u.name, u.email, u.phone, u.credits, u.plan_id, u.plan_expires_at, u.status, u.created_at, p.name as plan_name
        FROM users u LEFT JOIN plans p ON u.plan_id = p.id WHERE u.id = ?
    `).get(req.session.userId);

    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, user });
});

router.put('/profile', isUserAuth, async (req, res) => {
    try {
        const { name, phone } = req.body;
        db.prepare('UPDATE users SET name = ?, phone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(name, phone, req.session.userId);
        req.session.userName = name;
        res.json({ success: true, message: 'Profile updated' });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.put('/change-password', isUserAuth, async (req, res) => {
    try {
        const { current_password, new_password } = req.body;
        const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.session.userId);
        const isMatch = await bcrypt.compare(current_password, user.password_hash);
        if (!isMatch) return res.status(400).json({ success: false, message: 'Current password is incorrect' });

        const hash = await bcrypt.hash(new_password, 10);
        db.prepare('UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hash, req.session.userId);
        res.json({ success: true, message: 'Password changed' });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// PLANS (Public)
// =============================================

router.get('/plans', (req, res) => {
    try {
        const plans = db.prepare('SELECT * FROM plans WHERE is_active = 1 ORDER BY sort_order ASC').all();
        // Parse features
        plans.forEach(p => {
            try { p.features = JSON.parse(p.features); } catch { p.features = []; }
        });
        res.json({ success: true, plans });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// DASHBOARD
// =============================================

router.get('/dashboard', isUserAuth, (req, res) => {
    try {
        const user = db.prepare(`
            SELECT u.id, u.name, u.credits, u.plan_id, u.plan_expires_at, p.name as plan_name, p.credits as plan_credits
            FROM users u LEFT JOIN plans p ON u.plan_id = p.id WHERE u.id = ?
        `).get(req.session.userId);

        const usageCount = db.prepare('SELECT COUNT(*) as c FROM usage_logs WHERE user_id = ?').get(req.session.userId).c;

        const usageByService = db.prepare(`
            SELECT service_type, COUNT(*) as count FROM usage_logs WHERE user_id = ? GROUP BY service_type
        `).all(req.session.userId);

        const recentUsage = db.prepare(`
            SELECT * FROM usage_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10
        `).all(req.session.userId);

        const payments = db.prepare(`
            SELECT p.*, pl.name as plan_name FROM payments p
            LEFT JOIN plans pl ON p.plan_id = pl.id
            WHERE p.user_id = ? ORDER BY p.created_at DESC LIMIT 10
        `).all(req.session.userId);

        res.json({ success: true, user, usageCount, usageByService, recentUsage, payments });
    } catch (err) {
        console.error('Dashboard error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// PAYMENTS (User submit)
// =============================================

router.post('/payments', isUserAuth, (req, res) => {
    try {
        const { plan_id, method, transaction_id, sender_account } = req.body;
        if (!plan_id || !method || !transaction_id) {
            return res.status(400).json({ success: false, message: 'Plan, payment method and transaction ID required' });
        }

        const plan = db.prepare('SELECT * FROM plans WHERE id = ? AND is_active = 1').get(plan_id);
        if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

        const result = db.prepare(
            'INSERT INTO payments (user_id, plan_id, amount, method, transaction_id, sender_account, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(req.session.userId, plan_id, plan.price, method, transaction_id, sender_account || null, 'pending');

        res.json({ success: true, message: 'Payment submitted! It will be verified within 24 hours.', id: result.lastInsertRowid });
    } catch (err) {
        console.error('Payment error:', err);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// =============================================
// USAGE LOGS
// =============================================

router.get('/usage', isUserAuth, (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = 20;
        const offset = (page - 1) * limit;

        const total = db.prepare('SELECT COUNT(*) as c FROM usage_logs WHERE user_id = ?').get(req.session.userId).c;
        const logs = db.prepare(
            'SELECT * FROM usage_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?'
        ).all(req.session.userId, limit, offset);

        res.json({ success: true, logs, total, page, limit });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// Get payment accounts for display
router.get('/payment-accounts', (req, res) => {
    try {
        const rows = db.prepare("SELECT * FROM settings WHERE setting_key LIKE 'jazzcash%' OR setting_key LIKE 'easypaisa%' OR setting_key LIKE 'bank%'").all();
        const accounts = {};
        rows.forEach(r => { accounts[r.setting_key] = r.setting_value; });
        res.json({ success: true, accounts });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

module.exports = { router, isUserAuth };
