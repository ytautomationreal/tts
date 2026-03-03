-- AI Tools Platform Database Schema
-- Run this in MySQL to create the database and tables

CREATE DATABASE IF NOT EXISTS ai_tools_platform CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ai_tools_platform;

-- Admins table
CREATE TABLE IF NOT EXISTS admins (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Plans table
CREATE TABLE IF NOT EXISTS plans (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    price DECIMAL(10, 2) NOT NULL DEFAULT 0,
    credits INT NOT NULL DEFAULT 0,
    duration_days INT NOT NULL DEFAULT 30,
    features JSON,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Users table
CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(20),
    credits INT DEFAULT 0,
    plan_id INT DEFAULT NULL,
    plan_expires_at TIMESTAMP NULL,
    status ENUM('active', 'inactive', 'banned') DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Payments table
CREATE TABLE IF NOT EXISTS payments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    plan_id INT,
    amount DECIMAL(10, 2) NOT NULL,
    method ENUM('jazzcash', 'easypaisa', 'bank_transfer') NOT NULL,
    transaction_id VARCHAR(100),
    sender_account VARCHAR(50),
    proof_image VARCHAR(255),
    status ENUM('pending', 'verified', 'rejected') DEFAULT 'pending',
    admin_notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    verified_at TIMESTAMP NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Usage logs table
CREATE TABLE IF NOT EXISTS usage_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    service_type ENUM('tts', 'dialogue', 'clone_voice', 'dubbing') NOT NULL,
    credits_used INT DEFAULT 0,
    task_id VARCHAR(100),
    input_text TEXT,
    status ENUM('pending', 'processing', 'done', 'failed') DEFAULT 'pending',
    result_url VARCHAR(500),
    error_message TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Settings table (key-value store)
CREATE TABLE IF NOT EXISTS settings (
    setting_key VARCHAR(100) PRIMARY KEY,
    setting_value TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Default settings
INSERT INTO settings (setting_key, setting_value) VALUES
    ('site_name', 'AI Tools Pro'),
    ('ai33_api_key', 'sk-ai33pro-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6'),
    ('ai33_api_base', 'https://api.ai33.pro'),
    ('jazzcash_account', '03001234567'),
    ('jazzcash_name', 'AI Tools Pro'),
    ('easypaisa_account', '03001234567'),
    ('easypaisa_name', 'AI Tools Pro'),
    ('bank_name', 'HBL'),
    ('bank_account_number', '1234567890'),
    ('bank_account_title', 'AI Tools Pro'),
    ('currency', 'PKR'),
    ('currency_symbol', 'Rs.')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);

-- Default plans
INSERT INTO plans (name, description, price, credits, duration_days, features, is_active, sort_order) VALUES
    ('Starter', 'Perfect for trying out AI tools', 500, 10000, 30, '["Text to Speech","5 Voice Clones"]', TRUE, 1),
    ('Pro', 'For content creators and professionals', 2000, 50000, 30, '["Text to Speech","Text to Dialogue","20 Voice Clones","Auto Dubbing"]', TRUE, 2),
    ('Enterprise', 'Unlimited power for teams', 5000, 200000, 30, '["Text to Speech","Text to Dialogue","Unlimited Voice Clones","Auto Dubbing","Priority Support"]', TRUE, 3)
ON DUPLICATE KEY UPDATE name = VALUES(name);
