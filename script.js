// ============================================
// ai33.pro API Documentation Clone - JavaScript
// ============================================

document.addEventListener('DOMContentLoaded', () => {

    // ---- Tab Switching ----
    const tabs = document.querySelectorAll('.api-tab');
    const tabContents = document.querySelectorAll('.tab-content');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            // Remove active from all
            tabs.forEach(t => t.classList.remove('active'));
            tabContents.forEach(tc => tc.classList.remove('active'));

            // Activate clicked tab
            tab.classList.add('active');
            const targetId = 'tab-' + tab.dataset.tab;
            const targetContent = document.getElementById(targetId);
            if (targetContent) {
                targetContent.classList.add('active');
            }

            // Scroll content to top
            const apiContent = document.querySelector('.api-content');
            if (apiContent) apiContent.scrollTop = 0;
        });
    });

    // ---- Sidebar Toggle ----
    const toggleBtn = document.getElementById('toggleSidebar');
    const sidebar = document.getElementById('sidebar');

    if (toggleBtn && sidebar) {
        toggleBtn.addEventListener('click', () => {
            sidebar.classList.toggle('collapsed');
        });
    }

    // ---- Voice Tools Dropdown Toggle ----
    const voiceToggle = document.getElementById('voiceToolsToggle');
    const voiceItems = document.getElementById('voiceToolsItems');

    if (voiceToggle && voiceItems) {
        voiceToggle.addEventListener('click', () => {
            voiceToggle.classList.toggle('collapsed');
            voiceItems.classList.toggle('collapsed');
        });
    }

    // ---- API Key Visibility Toggle ----
    const apiKeyInput = document.getElementById('apiKeyInput');
    const toggleApiKeyBtn = document.getElementById('toggleApiKey');
    let apiKeyVisible = false;
    const apiKeyValue = 'sk-ai33pro-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';

    if (toggleApiKeyBtn && apiKeyInput) {
        toggleApiKeyBtn.addEventListener('click', () => {
            apiKeyVisible = !apiKeyVisible;
            if (apiKeyVisible) {
                apiKeyInput.type = 'text';
                apiKeyInput.value = apiKeyValue;
                toggleApiKeyBtn.innerHTML = '<i class="fas fa-eye-slash"></i>';
            } else {
                apiKeyInput.type = 'password';
                apiKeyInput.value = 'sk-ai33pro-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
                toggleApiKeyBtn.innerHTML = '<i class="fas fa-eye"></i>';
            }
        });
    }

    // ---- Copy API Key ----
    const copyApiKeyBtn = document.getElementById('copyApiKey');
    if (copyApiKeyBtn) {
        copyApiKeyBtn.addEventListener('click', () => {
            navigator.clipboard.writeText(apiKeyValue).then(() => {
                copyApiKeyBtn.innerHTML = '<i class="fas fa-check"></i>';
                setTimeout(() => {
                    copyApiKeyBtn.innerHTML = '<i class="fas fa-copy"></i>';
                }, 1500);
            }).catch(() => {
                // fallback
                const textArea = document.createElement('textarea');
                textArea.value = apiKeyValue;
                document.body.appendChild(textArea);
                textArea.select();
                document.execCommand('copy');
                document.body.removeChild(textArea);
                copyApiKeyBtn.innerHTML = '<i class="fas fa-check"></i>';
                setTimeout(() => {
                    copyApiKeyBtn.innerHTML = '<i class="fas fa-copy"></i>';
                }, 1500);
            });
        });
    }

    // ---- Copy Code Blocks ----
    const copyCodeBtns = document.querySelectorAll('.copy-code-btn');
    copyCodeBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const codeBlock = btn.closest('.code-block');
            const pre = codeBlock.querySelector('pre');
            if (!pre) return;

            const text = pre.textContent || pre.innerText;

            navigator.clipboard.writeText(text).then(() => {
                btn.classList.add('copied');
                btn.innerHTML = '<i class="fas fa-check"></i>';
                setTimeout(() => {
                    btn.classList.remove('copied');
                    btn.innerHTML = '<i class="fas fa-copy"></i>';
                }, 2000);
            }).catch(() => {
                const textArea = document.createElement('textarea');
                textArea.value = text;
                document.body.appendChild(textArea);
                textArea.select();
                document.execCommand('copy');
                document.body.removeChild(textArea);
                btn.classList.add('copied');
                btn.innerHTML = '<i class="fas fa-check"></i>';
                setTimeout(() => {
                    btn.classList.remove('copied');
                    btn.innerHTML = '<i class="fas fa-copy"></i>';
                }, 2000);
            });
        });
    });

    // ---- Refresh API Key (Mock) ----
    const refreshBtn = document.getElementById('refreshApiKey');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            refreshBtn.textContent = 'Refreshing...';
            refreshBtn.disabled = true;
            setTimeout(() => {
                refreshBtn.textContent = 'Refresh';
                refreshBtn.disabled = false;
            }, 1000);
        });
    }

    // ---- Smooth scroll for navigation items ----
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            // Remove active from all nav items
            navItems.forEach(ni => ni.classList.remove('active-page'));
            item.classList.add('active-page');
        });
    });

});
