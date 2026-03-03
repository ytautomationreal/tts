const Database = require('better-sqlite3');
const path = require('path');
require('dotenv').config();

const dbPath = path.join(__dirname, '..', 'database', 'ai_tools.db');
const db = new Database(dbPath);

// Enable WAL mode for better concurrent performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables if they don't exist
db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        price REAL NOT NULL DEFAULT 0,
        credits INTEGER NOT NULL DEFAULT 0,
        duration_days INTEGER NOT NULL DEFAULT 30,
        features TEXT,
        is_active INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        phone TEXT,
        credits INTEGER DEFAULT 0,
        plan_id INTEGER DEFAULT NULL,
        plan_expires_at DATETIME,
        status TEXT DEFAULT 'active' CHECK(status IN ('active','inactive','banned')),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        plan_id INTEGER,
        amount REAL NOT NULL,
        method TEXT NOT NULL CHECK(method IN ('jazzcash','easypaisa','bank_transfer')),
        transaction_id TEXT,
        sender_account TEXT,
        proof_image TEXT,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending','verified','rejected')),
        admin_notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        verified_at DATETIME,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS usage_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        service_type TEXT NOT NULL CHECK(service_type IN ('tts','dialogue','clone_voice','dubbing','image_gen')),
        credits_used INTEGER DEFAULT 0,
        task_id TEXT,
        input_text TEXT,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending','processing','done','failed')),
        result_url TEXT,
        error_message TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
        setting_key TEXT PRIMARY KEY,
        setting_value TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
`);

// Add new columns to usage_logs if they don't exist (migration for existing DBs)
try { db.exec('ALTER TABLE usage_logs ADD COLUMN engine TEXT DEFAULT NULL'); } catch (e) { /* column exists */ }
try { db.exec('ALTER TABLE usage_logs ADD COLUMN model TEXT DEFAULT NULL'); } catch (e) { /* column exists */ }
try { db.exec('ALTER TABLE usage_logs ADD COLUMN voice_name TEXT DEFAULT NULL'); } catch (e) { /* column exists */ }

// Migration: update service_type CHECK constraint to include 'image_gen'
try {
    // Test if image_gen is already allowed
    db.exec("INSERT INTO usage_logs (user_id, service_type, credits_used, status) VALUES (0, 'image_gen', 0, 'done')");
    db.exec("DELETE FROM usage_logs WHERE user_id = 0 AND service_type = 'image_gen'");
} catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT_CHECK') {
        console.log('⬆️  Migrating usage_logs to add image_gen service type...');
        db.exec(`
            ALTER TABLE usage_logs RENAME TO usage_logs_old;
            CREATE TABLE usage_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                service_type TEXT NOT NULL CHECK(service_type IN ('tts','dialogue','clone_voice','dubbing','image_gen')),
                credits_used INTEGER DEFAULT 0,
                task_id TEXT,
                input_text TEXT,
                status TEXT DEFAULT 'pending' CHECK(status IN ('pending','processing','done','failed')),
                result_url TEXT,
                error_message TEXT,
                engine TEXT DEFAULT NULL,
                model TEXT DEFAULT NULL,
                voice_name TEXT DEFAULT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            INSERT INTO usage_logs SELECT * FROM usage_logs_old;
            DROP TABLE usage_logs_old;
        `);
        console.log('✅ usage_logs migrated successfully');
    }
}

// Insert default settings if not exist
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (setting_key, setting_value) VALUES (?, ?)');
const defaultSettings = [
    ['site_name', 'AI Tools Pro'],
    ['ai33_api_key', process.env.AI33_API_KEY || 'sk-ai33pro-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6'],
    ['ai33_api_base', process.env.AI33_API_BASE || 'https://api.ai33.pro'],
    ['jazzcash_account', '03001234567'],
    ['jazzcash_name', 'AI Tools Pro'],
    ['easypaisa_account', '03001234567'],
    ['easypaisa_name', 'AI Tools Pro'],
    ['bank_name', 'HBL'],
    ['bank_account_number', '1234567890'],
    ['bank_account_title', 'AI Tools Pro'],
    ['currency', 'PKR'],
    ['currency_symbol', 'Rs.'],
];

const insertSettings = db.transaction(() => {
    for (const [key, value] of defaultSettings) {
        insertSetting.run(key, value);
    }
});
insertSettings();

// Insert default plans if none exist
const planCount = db.prepare('SELECT COUNT(*) as count FROM plans').get();
if (planCount.count === 0) {
    const insertPlan = db.prepare('INSERT INTO plans (name, description, price, credits, duration_days, features, is_active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insertPlans = db.transaction(() => {
        insertPlan.run('Starter', 'Perfect for trying out AI tools', 500, 10000, 30, '["Text to Speech","5 Voice Clones"]', 1, 1);
        insertPlan.run('Pro', 'For content creators and professionals', 2000, 50000, 30, '["Text to Speech","Text to Dialogue","20 Voice Clones","Auto Dubbing"]', 1, 2);
        insertPlan.run('Enterprise', 'Unlimited power for teams', 5000, 200000, 30, '["Text to Speech","Text to Dialogue","Unlimited Voice Clones","Auto Dubbing","Priority Support"]', 1, 3);
    });
    insertPlans();
    console.log('✅ Default plans created');
}

module.exports = db;
