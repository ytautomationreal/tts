require('dotenv').config();
const express = require('express');
const session = require('express-session');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('./config/database');
const adminRoutes = require('./routes/admin');
const { router: userRoutes } = require('./routes/user');
const aiRoutes = require('./routes/ai');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
    secret: process.env.SESSION_SECRET || 'change-this-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: false,
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000
    }
}));

// Static files
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// API Routes
app.use('/api/admin', adminRoutes);
app.use('/api/user', userRoutes);
app.use('/api/ai', aiRoutes);

// Page redirects
app.get('/admin', (req, res) => {
    res.redirect('/admin/login.html');
});

// Initialize admin account
async function initializeApp() {
    try {
        // Check if admin exists, if not create default
        const adminCount = db.prepare('SELECT COUNT(*) as count FROM admins').get();
        if (adminCount.count === 0) {
            const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'naimal123', 10);
            db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(
                process.env.ADMIN_USERNAME || 'irfan',
                hash
            );
            console.log('✅ Default admin account created (username: irfan)');
        }

        console.log('✅ SQLite database ready');

        // Start server
        app.listen(PORT, () => {
            console.log(`\n🚀 AI Tools Platform running on http://localhost:${PORT}`);
            console.log(`📊 Admin Panel: http://localhost:${PORT}/admin/login.html`);
            console.log(`\n   Admin Login: irfan / naimal123\n`);
        });
    } catch (err) {
        console.error('❌ Failed to initialize:', err.message);
        process.exit(1);
    }
}

initializeApp();
