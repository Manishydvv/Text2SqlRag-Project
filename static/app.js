// State
let isProcessing = false;
let totalSavings = 0;

// DOM Elements
const chatContainer = document.getElementById('chatContainer');
const questionInput = document.getElementById('questionInput');
const sendBtn = document.getElementById('sendBtn');
const uploadZone = document.getElementById('uploadZone');
const fileInput = document.getElementById('fileInput');
const documentList = document.getElementById('documentList');
const systemStatus = document.getElementById('systemStatus');
const autoApproveToggle = document.getElementById('autoApproveToggle');
const savingsBadge = document.getElementById('savingsBadge');

// Modal Elements
const modalOverlay = document.getElementById('modalOverlay');
const modalTitle = document.getElementById('modalTitle');
const modalBody = document.getElementById('modalBody');
const modalClose = document.getElementById('modalClose');

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    checkHealth();
    fetchDocuments();
    fetchStats();
    
    // Set up Marked.js to open links in new tab and handle tables safely
    marked.setOptions({
        gfm: true,
        breaks: true
    });
});

// Toast Notifications
function showToast(message, type = 'success') {
    let container = document.querySelector('.toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container';
        document.body.appendChild(container);
    }
    
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icon = type === 'success' ? 'fa-check-circle' : (type === 'error' ? 'fa-circle-exclamation' : 'fa-info-circle');
    
    toast.innerHTML = `<i class="fa-solid ${icon}"></i> <span>${message}</span>`;
    container.appendChild(toast);
    
    setTimeout(() => {
        toast.style.animation = 'fadeOut 0.3s ease forwards';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// Check Health
async function checkHealth() {
    try {
        const res = await fetch('/health');
        if (res.ok) {
            systemStatus.textContent = 'System Online';
            systemStatus.previousElementSibling.style.backgroundColor = 'var(--accent-success)';
        } else {
            systemStatus.textContent = 'System Degraded';
            systemStatus.previousElementSibling.style.backgroundColor = 'var(--accent-danger)';
        }
    } catch (e) {
        systemStatus.textContent = 'System Offline';
        systemStatus.previousElementSibling.style.backgroundColor = 'var(--text-muted)';
        systemStatus.previousElementSibling.style.animation = 'none';
    }
}

// Fetch Stats for Savings
async function fetchStats() {
    try {
        const res = await fetch('/stats');
        const data = await res.json();
        if (data.query_cache && data.query_cache.total_estimated_savings) {
            savingsBadge.innerHTML = `<i class="fa-solid fa-piggy-bank"></i> Saved: ${data.query_cache.total_estimated_savings}`;
        }
    } catch (e) {
        console.error("Failed to fetch stats", e);
    }
}

// Fetch Documents
async function fetchDocuments() {
    try {
        const res = await fetch('/documents');
        const data = await res.json();
        
        documentList.innerHTML = '';
        if (data.documents && data.documents.length > 0) {
            data.documents.forEach(doc => {
                const li = document.createElement('li');
                li.className = 'doc-item';
                
                // Determine icon by extension
                let icon = 'fa-file-lines';
                if (doc.filename.endsWith('.pdf')) icon = 'fa-file-pdf';
                if (doc.filename.endsWith('.csv')) icon = 'fa-file-csv';
                
                const sizeKB = (doc.size_bytes / 1024).toFixed(1);
                
                li.innerHTML = `
                    <i class="fa-solid ${icon} doc-icon"></i>
                    <span class="doc-name" title="${doc.filename}">${doc.filename.length > 20 ? doc.filename.substring(0, 20) + '...' : doc.filename}</span>
                    <span class="doc-size">${sizeKB} KB</span>
                `;
                documentList.appendChild(li);
            });
        } else {
            documentList.innerHTML = '<li class="doc-item"><span style="color:var(--text-muted);font-size:0.8rem;text-align:center;width:100%">No documents uploaded yet</span></li>';
        }
    } catch (e) {
        console.error("Failed to fetch documents", e);
    }
}

// File Upload Handling
uploadZone.addEventListener('click', () => fileInput.click());

uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('dragover');
});

uploadZone.addEventListener('dragleave', () => {
    uploadZone.classList.remove('dragover');
});

uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
        handleUpload(e.dataTransfer.files[0]);
    }
});

fileInput.addEventListener('change', () => {
    if (fileInput.files.length > 0) {
        handleUpload(fileInput.files[0]);
    }
});

async function handleUpload(file) {
    if (file.size > 6 * 1024 * 1024) {
        showToast(`File too large! AWS Lambda has a 6MB upload limit.`, 'error');
        return;
    }

    const formData = new FormData();
    formData.append('file', file);
    
    const progressFill = document.querySelector('.progress-fill');
    const progressBar = document.getElementById('uploadProgress');
    
    progressBar.classList.remove('hidden');
    progressFill.style.width = '30%';
    
    try {
        const res = await fetch('/upload', {
            method: 'POST',
            body: formData
        });
        
        progressFill.style.width = '100%';
        const data = await res.json();
        
        if (res.ok) {
            showToast(`Uploaded ${data.filename} successfully!`);
            fetchDocuments();
        } else {
            showToast(data.detail || 'Upload failed', 'error');
        }
    } catch (e) {
        showToast('Network error during upload', 'error');
    } finally {
        setTimeout(() => {
            progressBar.classList.add('hidden');
            progressFill.style.width = '0%';
            fileInput.value = '';
        }, 1000);
    }
}

// Chat Input Handling
questionInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendQuery();
    }
});

sendBtn.addEventListener('click', sendQuery);

async function sendQuery() {
    const question = questionInput.value.trim();
    if (!question || isProcessing) return;
    
    // Add user message
    appendMessage(question, 'user');
    questionInput.value = '';
    questionInput.style.height = 'auto'; // Reset height
    
    // Add loading indicator
    isProcessing = true;
    sendBtn.disabled = true;
    const loadingId = appendLoadingIndicator();
    
    try {
        const autoApprove = autoApproveToggle.checked;
        const params = new URLSearchParams({
            question: question,
            auto_approve_sql: autoApprove,
            top_k: 3
        });
        
        const res = await fetch(`/query?${params.toString()}`, {
            method: 'POST'
        });
        
        const data = await res.json();
        removeLoadingIndicator(loadingId);
        
        if (!res.ok) {
            appendMessage(`Error: ${data.detail || 'Failed to process query'}`, 'system');
            return;
        }
        
        // Render Response
        renderResponse(data);
        
        // Update stats if cached
        fetchStats();
        
    } catch (e) {
        removeLoadingIndicator(loadingId);
        appendMessage('Network error occurred. Please try again.', 'system');
    } finally {
        isProcessing = false;
        sendBtn.disabled = false;
    }
}

// Auto resize textarea
questionInput.addEventListener('input', function() {
    this.style.height = 'auto';
    this.style.height = (this.scrollHeight) + 'px';
    if(this.value === '') this.style.height = 'auto';
});

// UI Rendering Functions
function appendMessage(content, sender = 'system', isHtml = false) {
    const div = document.createElement('div');
    div.className = `message ${sender}-message`;
    
    const icon = sender === 'user' ? 'fa-user' : 'fa-robot';
    
    const contentHtml = isHtml ? content : `<p>${content}</p>`;
    
    div.innerHTML = `
        <div class="message-avatar"><i class="fa-solid ${icon}"></i></div>
        <div class="message-content">${contentHtml}</div>
    `;
    
    chatContainer.appendChild(div);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return div;
}

function appendLoadingIndicator() {
    const id = 'loading-' + Date.now();
    const div = document.createElement('div');
    div.className = 'message system-message';
    div.id = id;
    
    div.innerHTML = `
        <div class="message-avatar"><i class="fa-solid fa-robot"></i></div>
        <div class="message-content">
            <div class="typing-indicator">
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
            </div>
        </div>
    `;
    
    chatContainer.appendChild(div);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return id;
}

function removeLoadingIndicator(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
}

function renderResponse(data) {
    let html = '';
    let hasMeta = false;
    let metaHtml = '<div class="meta-badges">';
    
    metaHtml += `<span class="badge route"><i class="fa-solid fa-route"></i> Route: ${data.route}</span>`;
    
    if (data.route === 'HYBRID') {
        html += `<h3><i class="fa-solid fa-layer-group"></i> Hybrid Response</h3>`;
    }
    
    // Normalize data structure for pure routes
    let doc = data.document_component;
    let sql = data.sql_component;
    
    if (data.route === 'DOCUMENTS') doc = data;
    if (data.route === 'SQL') sql = data;

    // Process Document Component
    if (doc) {
        html += marked.parse(doc.answer || "No answer generated.");
        
        if (doc.cached) {
            hasMeta = true;
            metaHtml += `<span class="badge cache-hit"><i class="fa-solid fa-bolt"></i> RAG Cached</span>`;
        }
        
        if (doc.sources && doc.sources.length > 0) {
            html += `<div class="source-list"><strong>Sources:</strong>`;
            doc.sources.forEach(src => {
                html += `<div class="source-item">
                    <i class="fa-solid fa-file-pdf doc-icon"></i> ${src.filename} (Page ${src.page || 'N/A'})
                </div>`;
            });
            html += `</div>`;
        }
    }
    
    // Process SQL Component
    if (sql) {
        if (data.route === 'HYBRID') html += `<hr style="margin: 1rem 0; border-color: var(--border-color)">`;
        
        if (sql.cached) {
            hasMeta = true;
            metaHtml += `<span class="badge cache-hit"><i class="fa-solid fa-bolt"></i> SQL Cached</span>`;
        }
        
        if (sql.status === 'executed' && sql.results) {
            // Render Table
            html += `<h3><i class="fa-solid fa-table"></i> Data Results</h3>`;
            html += renderTable(sql.results);
            html += `<details style="margin-top:0.5rem; font-size:0.8rem; color:var(--text-muted)">
                        <summary>View SQL Query</summary>
                        <pre><code>${sql.sql}</code></pre>
                     </details>`;
        } else if (sql.status === 'pending_approval') {
            // Render Pending Approval UI
            html += `<h3><i class="fa-solid fa-shield-halved"></i> SQL Approval Required</h3>`;
            html += `<p>${sql.explanation || 'Generated query needs review:'}</p>`;
            html += `<pre><code>${sql.sql}</code></pre>`;
            html += `<div class="sql-actions" id="actions-${sql.query_id}">
                        <button class="btn btn-primary btn-sm" onclick="executeSql('${sql.query_id}')"><i class="fa-solid fa-play"></i> Execute Query</button>
                     </div>`;
        } else if (sql.error) {
            html += `<p style="color:var(--accent-danger)"><i class="fa-solid fa-triangle-exclamation"></i> SQL Error: ${sql.error}</p>`;
        }
    }
    
    metaHtml += '</div>';
    html += metaHtml; // Always add route badge
    
    appendMessage(html, 'system', true);
}

function renderTable(results) {
    if (!results || results.length === 0) return '<p>No results found.</p>';
    
    // If it's a pandas dataframe dict format from Vanna
    let data = results;
    if (typeof results === 'object' && !Array.isArray(results) && results.columns) {
        // Convert to array of objects if needed, or handle directly
        // Usually FastAPI returns list of dicts. Assuming list of dicts.
    }
    
    if (Array.isArray(results) && results.length > 0) {
        const columns = Object.keys(results[0]);
        let table = '<table><thead><tr>';
        
        columns.forEach(col => {
            table += `<th>${col}</th>`;
        });
        table += '</tr></thead><tbody>';
        
        results.forEach(row => {
            table += '<tr>';
            columns.forEach(col => {
                table += `<td>${row[col] !== null ? row[col] : '<em>null</em>'}</td>`;
            });
            table += '</tr>';
        });
        table += '</tbody></table>';
        return table;
    }
    return '<pre>' + JSON.stringify(results, null, 2) + '</pre>';
}

// Global function to execute pending SQL from chat
window.executeSql = async function(queryId) {
    const actionsDiv = document.getElementById(`actions-${queryId}`);
    if (actionsDiv) {
        actionsDiv.innerHTML = '<span style="color:var(--text-secondary)"><i class="fa-solid fa-spinner fa-spin"></i> Executing...</span>';
    }
    
    try {
        const params = new URLSearchParams({ query_id: queryId, approved: true });
        const res = await fetch(`/query/sql/execute?${params.toString()}`, {
            method: 'POST'
        });
        const data = await res.json();
        
        if (res.ok) {
            if (actionsDiv) actionsDiv.innerHTML = '<span style="color:var(--accent-success)"><i class="fa-solid fa-check"></i> Executed successfully</span>';
            
            let html = `<h3><i class="fa-solid fa-table"></i> Data Results</h3>`;
            html += renderTable(data.results);
            appendMessage(html, 'system', true);
            fetchStats();
        } else {
            if (actionsDiv) actionsDiv.innerHTML = '<span style="color:var(--accent-danger)"><i class="fa-solid fa-xmark"></i> Execution failed</span>';
            showToast(`SQL Error: ${data.detail}`, 'error');
        }
    } catch (e) {
        if (actionsDiv) actionsDiv.innerHTML = '<span style="color:var(--accent-danger)"><i class="fa-solid fa-xmark"></i> Network Error</span>';
    }
};

// Modals
function openModal(title, contentHtml) {
    modalTitle.textContent = title;
    modalBody.innerHTML = contentHtml;
    modalOverlay.classList.remove('hidden');
}

modalClose.addEventListener('click', () => modalOverlay.classList.add('hidden'));
modalOverlay.addEventListener('click', (e) => {
    if (e.target === modalOverlay) modalOverlay.classList.add('hidden');
});

// Settings & Management Buttons
document.getElementById('btnStats').addEventListener('click', async () => {
    try {
        const res = await fetch('/cache/query/stats');
        const data = await res.json();
        
        let html = '<h3>Cache Statistics</h3>';
        if (data.cache_stats && data.cache_stats.cache_types) {
            const types = data.cache_stats.cache_types;
            html += `
                <table style="width:100%; border-collapse:collapse; margin-top:1rem;">
                    <tr style="border-bottom:1px solid var(--border-color); text-align:left;">
                        <th style="padding:0.5rem">Type</th>
                        <th style="padding:0.5rem">Hits</th>
                        <th style="padding:0.5rem">Hit Rate</th>
                        <th style="padding:0.5rem">Saved ($)</th>
                    </tr>
            `;
            for (const [type, stat] of Object.entries(types)) {
                html += `
                    <tr style="border-bottom:1px solid var(--border-color);">
                        <td style="padding:0.5rem; text-transform:capitalize">${type}</td>
                        <td style="padding:0.5rem">${stat.hits} / ${stat.total_queries}</td>
                        <td style="padding:0.5rem">${stat.hit_rate}</td>
                        <td style="padding:0.5rem; color:var(--accent-success)">${stat.estimated_cost_saved}</td>
                    </tr>
                `;
            }
            html += `</table>`;
            html += `<p style="margin-top:1rem; font-weight:bold; color:var(--accent-success)">Total Estimated Savings: ${data.total_estimated_savings}</p>`;
        } else {
            html += '<p>Stats not available. Redis cache might be disabled.</p>';
        }
        
        openModal('System Statistics', html);
    } catch (e) {
        showToast('Failed to fetch stats', 'error');
    }
});

document.getElementById('btnPendingSql').addEventListener('click', async () => {
    try {
        const res = await fetch('/query/sql/pending');
        const data = await res.json();
        
        let html = '';
        if (data.pending_queries && data.pending_queries.length > 0) {
            data.pending_queries.forEach(q => {
                html += `
                    <div style="background:rgba(255,255,255,0.05); padding:1rem; border-radius:0.5rem; margin-bottom:1rem; border:1px solid var(--border-color)">
                        <p><strong>Question:</strong> ${q.question || 'N/A'}</p>
                        <pre style="background:rgba(0,0,0,0.3); padding:0.5rem; border-radius:0.25rem; margin:0.5rem 0"><code style="color:var(--accent-primary)">${q.sql}</code></pre>
                        <button class="btn btn-primary btn-sm" onclick="executeSql('${q.query_id}'); document.getElementById('modalClose').click();"><i class="fa-solid fa-play"></i> Execute</button>
                    </div>
                `;
            });
        } else {
            html = '<p style="text-align:center; color:var(--text-muted)">No pending SQL queries.</p>';
        }
        
        openModal('Pending SQL Approvals', html);
    } catch (e) {
        showToast('Failed to fetch pending queries', 'error');
    }
});

document.getElementById('btnClearCache').addEventListener('click', async () => {
    if (confirm('Are you sure you want to clear all query and document caches? This cannot be undone.')) {
        try {
            // Clear Query Cache
            await fetch('/cache/query', { method: 'DELETE' });
            // Clear Vectors
            await fetch('/vectors/clear?namespace=default&confirm=true', { method: 'DELETE' });
            
            showToast('All caches cleared successfully');
            fetchStats();
        } catch (e) {
            showToast('Error clearing caches', 'error');
        }
    }
});
