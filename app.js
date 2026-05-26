// LeadMine — B2B Lead Automation
// Connects to Apollo.io People Search API + Hunter.io Email Finder

let leads = [];
let activeIndustry = 'all';

const INDUSTRY_BADGE = {
  'aec': 'badge-aec',
  'architecture': 'badge-aec',
  'engineering': 'badge-aec',
  'construction': 'badge-aec',
  'information technology': 'badge-tech',
  'software': 'badge-tech',
  'technology': 'badge-tech',
  'textile': 'badge-textile',
  'manufacturing': 'badge-mfg',
  'healthcare': 'badge-health',
  'medical': 'badge-health',
  'financial services': 'badge-finance',
  'banking': 'badge-finance',
  'finance': 'badge-finance',
  'logistics': 'badge-logis',
  'transportation': 'badge-logis',
};

// ── On load ─────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  checkApiStatus();
});

function checkApiStatus() {
  const apolloKey = localStorage.getItem('apollo_key');
  const hunterKey = localStorage.getItem('hunter_key');
  const dot  = document.getElementById('status-dot');
  const text = document.getElementById('status-text');

  if (apolloKey && hunterKey) {
    dot.className  = 'dot connected';
    text.textContent = 'Apollo.io + Hunter.io connected';
  } else if (apolloKey) {
    dot.className  = 'dot connected';
    text.textContent = 'Apollo.io connected (Hunter.io not configured)';
  } else if (hunterKey) {
    dot.className  = 'dot connected';
    text.textContent = 'Hunter.io connected (Apollo.io not configured)';
  } else {
    dot.className  = 'dot error';
    text.textContent = 'No API keys configured — using demo data';
  }
}

// ── Chip selection ───────────────────────────────────────
function setChip(el, industry) {
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  activeIndustry = industry;
}

// ── Main search ──────────────────────────────────────────
async function runSearch() {
  const btn = document.getElementById('btn-search');
  btn.disabled = true;

  showProgress('Searching leads...');

  const apolloKey = localStorage.getItem('apollo_key');

  try {
    if (apolloKey) {
      leads = await searchApollo(apolloKey);
    } else {
      // Demo mode — sample data so tool works without API key
      await fakePause(1400);
      leads = getDemoData();
    }

    // Optionally enrich emails via Hunter.io
    const hunterKey = localStorage.getItem('hunter_key');
    if (hunterKey && leads.length > 0) {
      updateProgress('Enriching emails via Hunter.io...', 85);
      leads = await enrichWithHunter(leads, hunterKey);
    }

    updateProgress('Done!', 100);
    await fakePause(400);
    hideProgress();
    renderResults();

  } catch (err) {
    hideProgress();
    showError(err.message);
  } finally {
    btn.disabled = false;
  }
}

// ── Apollo.io People Search ──────────────────────────────
async function searchApollo(apiKey) {
  const company   = document.getElementById('f-company').value.trim();
  const location  = document.getElementById('f-location').value.trim()
                    || localStorage.getItem('apollo_region') || '';
  const titleSeniority = document.getElementById('f-title').value;
  const sizeRaw   = document.getElementById('f-size').value;
  const limit     = parseInt(document.getElementById('f-limit').value) || 25;

  const body = {
    api_key: apiKey,
    page: 1,
    per_page: limit,
    contact_email_status: ['verified', 'guessed', 'unavailable', 'bounced', 'pending_manual_fulfillment'],
  };

  // Industry
  if (activeIndustry !== 'all') body.organization_industry_tag_ids = [activeIndustry];

  // Company name keyword
  if (company) body.q_organization_name = company;

  // Location
  if (location) body.person_locations = [location];

  // Seniority
  if (titleSeniority) body.person_seniorities = [titleSeniority];

  // Company size range
  if (sizeRaw) {
    const [min, max] = sizeRaw.split(',');
    body.organization_num_employees_ranges = [`${min},${max || ''}`];
  }

  updateProgress('Querying Apollo.io...', 40);

  const resp = await fetch('https://api.apollo.io/v1/mixed_people/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.message || `Apollo API error: ${resp.status}`);
  }

  const data = await resp.json();
  updateProgress('Processing results...', 70);

  return (data.people || []).map(p => ({
    id: p.id,
    company: p.organization?.name || '—',
    contact: `${p.first_name || ''} ${p.last_name || ''}`.trim() || '—',
    title: p.title || '—',
    industry: p.organization?.industry || '—',
    location: [p.city, p.state, p.country].filter(Boolean).join(', ') || '—',
    email: p.email || '',
    phone: p.phone_numbers?.[0]?.raw_number || '',
    linkedin: p.linkedin_url || '',
    companySize: p.organization?.estimated_num_employees || '',
    source: 'Apollo.io',
    verified: p.email_status === 'verified',
  }));
}

// ── Hunter.io Email Enrichment ───────────────────────────
async function enrichWithHunter(leads, apiKey) {
  const enriched = [];
  for (const lead of leads) {
    if (lead.email) { enriched.push(lead); continue; }
    try {
      const domain = lead.company.toLowerCase().replace(/\s+/g, '') + '.com';
      const firstName = lead.contact.split(' ')[0];
      const lastName  = lead.contact.split(' ').slice(1).join(' ');
      const url = `https://api.hunter.io/v2/email-finder?domain=${domain}&first_name=${encodeURIComponent(firstName)}&last_name=${encodeURIComponent(lastName)}&api_key=${apiKey}`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (data.data?.email) {
        lead.email    = data.data.email;
        lead.verified = data.data.score > 80;
        lead.source   = 'Apollo.io + Hunter.io';
      }
    } catch (_) {}
    enriched.push(lead);
  }
  return enriched;
}

// ── Render results ───────────────────────────────────────
function renderResults() {
  const tbody = document.getElementById('leads-body');
  const tableWrap = document.getElementById('table-wrap');
  const emptyState = document.getElementById('empty-state');
  const statsSection = document.getElementById('stats-section');

  if (!leads.length) {
    emptyState.style.display = 'block';
    tableWrap.style.display  = 'none';
    statsSection.style.display = 'none';
    return;
  }

  // Stats
  document.getElementById('s-total').textContent   = leads.length;
  document.getElementById('s-email').textContent   = leads.filter(l => l.email).length;
  document.getElementById('s-phone').textContent   = leads.filter(l => l.phone).length;
  document.getElementById('s-verified').textContent= leads.filter(l => l.verified).length;
  statsSection.style.display = 'block';

  // Export buttons
  document.getElementById('btn-export').style.display       = 'inline-flex';
  document.getElementById('btn-export-excel').style.display = 'inline-flex';

  // Table rows
  tbody.innerHTML = leads.map((l, i) => {
    const industryKey = (l.industry || '').toLowerCase();
    const badgeClass = INDUSTRY_BADGE[industryKey] || 'badge-other';
    const vClass = l.verified ? 'v-yes' : (l.email ? 'v-unk' : 'v-no');
    const vTitle = l.verified ? 'Verified' : (l.email ? 'Unverified' : 'No email');

    return `<tr>
      <td><input type="checkbox" class="row-chk" data-idx="${i}" /></td>
      <td>
        <strong>${esc(l.company)}</strong>
        ${l.companySize ? `<br><span style="font-size:11px;color:var(--text3);">${l.companySize} employees</span>` : ''}
      </td>
      <td>${esc(l.contact)}</td>
      <td style="font-size:12px;color:var(--text2);">${esc(l.title)}</td>
      <td><span class="badge ${badgeClass}">${esc(l.industry)}</span></td>
      <td style="font-size:12px;">${esc(l.location)}</td>
      <td style="font-size:12px;">
        ${l.email
          ? `<span class="verified-dot ${vClass}" title="${vTitle}"></span><a href="mailto:${esc(l.email)}">${esc(l.email)}</a>`
          : '<span style="color:var(--text3);">—</span>'}
      </td>
      <td style="font-size:12px;">${l.phone ? esc(l.phone) : '<span style="color:var(--text3);">—</span>'}</td>
      <td style="font-size:11px;color:var(--text3);">${esc(l.source)}</td>
    </tr>`;
  }).join('');

  emptyState.style.display = 'none';
  tableWrap.style.display  = 'block';
}

// ── Select all rows ──────────────────────────────────────
function toggleAll(master) {
  document.querySelectorAll('.row-chk').forEach(c => c.checked = master.checked);
}

// ── Export CSV ───────────────────────────────────────────
function exportCSV() {
  const selected = getSelected();
  if (!selected.length) return alert('No leads to export.');
  const headers = ['Company','Contact Person','Title','Industry','Location','Email','Phone','Verified','Source'];
  const rows = selected.map(l =>
    [l.company, l.contact, l.title, l.industry, l.location, l.email, l.phone,
     l.verified ? 'Yes' : 'No', l.source].map(v => `"${(v||'').replace(/"/g,'""')}"`).join(',')
  );
  downloadFile([headers.join(','), ...rows].join('\n'), 'b2b_leads.csv', 'text/csv');
}

// ── Export Excel-ready CSV (UTF-8 BOM for Excel) ─────────
function exportExcel() {
  const selected = getSelected();
  if (!selected.length) return alert('No leads to export.');
  const headers = ['Company','Contact Person','Title','Industry','Location','Email','Phone','Company Size','Verified','Source'];
  const rows = selected.map(l =>
    [l.company, l.contact, l.title, l.industry, l.location, l.email, l.phone,
     l.companySize, l.verified ? 'Yes' : 'No', l.source].map(v => `"${(v||'').replace(/"/g,'""')}"`).join(',')
  );
  const bom = '\uFEFF';
  downloadFile(bom + [headers.join(','), ...rows].join('\n'), 'b2b_leads_excel.csv', 'text/csv;charset=utf-8;');
}

function getSelected() {
  const checked = [...document.querySelectorAll('.row-chk:checked')];
  if (!checked.length) return leads; // if none selected, export all
  return checked.map(c => leads[parseInt(c.dataset.idx)]);
}

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ── Helpers ──────────────────────────────────────────────
function clearAll() {
  document.getElementById('f-company').value  = '';
  document.getElementById('f-location').value = '';
  document.getElementById('f-title').value    = '';
  document.getElementById('f-size').value     = '';
  document.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', i === 0));
  activeIndustry = 'all';
  leads = [];
  document.getElementById('leads-body').innerHTML = '';
  document.getElementById('table-wrap').style.display  = 'none';
  document.getElementById('empty-state').style.display = 'block';
  document.getElementById('stats-section').style.display = 'none';
  document.getElementById('btn-export').style.display  = 'none';
  document.getElementById('btn-export-excel').style.display = 'none';
}

function showProgress(msg) {
  document.getElementById('progress-wrap').style.display  = 'block';
  document.getElementById('progress-label').textContent   = msg;
  document.getElementById('progress-fill').style.width    = '15%';
}
function updateProgress(msg, pct) {
  document.getElementById('progress-label').textContent = msg;
  document.getElementById('progress-fill').style.width  = pct + '%';
}
function hideProgress() {
  setTimeout(() => {
    document.getElementById('progress-wrap').style.display = 'none';
    document.getElementById('progress-fill').style.width   = '0%';
  }, 500);
}
function showError(msg) {
  document.getElementById('empty-state').innerHTML =
    `<div class="empty-icon" style="color:#ff6b6b;">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
    </div>
    <p style="color:#ff9e9e;">Error: ${esc(msg)}</p>
    <p class="empty-hint">Check your API key in <a href="config.html">API Settings</a> or check your internet connection.</p>`;
  document.getElementById('empty-state').style.display = 'block';
  document.getElementById('table-wrap').style.display  = 'none';
}

function esc(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function fakePause(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Demo data (shown when no API key configured) ─────────
function getDemoData() {
  const location = document.getElementById('f-location').value.trim() || 'India';
  return [
    { company:'Granite Construction', contact:'James Webber', title:'VP Operations', industry:'Construction', location:'California, USA', email:'j.webber@granite.com', phone:'+1 408-555-0121', companySize:'5000+', source:'Demo', verified:true },
    { company:'DPR Construction', contact:'Sarah Lin', title:'Director of Projects', industry:'Construction', location:'California, USA', email:'s.lin@dprconstruction.com', phone:'+1 650-555-0134', companySize:'5000+', source:'Demo', verified:true },
    { company:'Infosys Ltd', contact:'Arun Kumar', title:'Chief Technology Officer', industry:'Information Technology', location:'Chennai, '+location, email:'arun.k@infosys.com', phone:'+91 44-555-0101', companySize:'300000+', source:'Demo', verified:true },
    { company:'Wipro Technologies', contact:'Meena Raj', title:'Vice President', industry:'Information Technology', location:'Bangalore, '+location, email:'m.raj@wipro.com', phone:'+91 80-555-0202', companySize:'200000+', source:'Demo', verified:false },
    { company:'Tirupur Knit Exports', contact:'P. Selvaraj', title:'Director', industry:'Textile', location:'Tirupur, '+location, email:'selva@tirupurknit.com', phone:'+91 421-555-0404', companySize:'200', source:'Demo', verified:true },
    { company:'Apollo Hospitals', contact:'Dr. Nisha Thomas', title:'Director', industry:'Healthcare', location:'Chennai, '+location, email:'n.thomas@apollohospitals.com', phone:'+91 44-555-0505', companySize:'70000+', source:'Demo', verified:true },
    { company:'Maersk Logistics', contact:'Tom Hansen', title:'VP Supply Chain', industry:'Logistics', location:'Mumbai, '+location, email:'t.hansen@maersk.com', phone:'+91 22-555-0606', companySize:'100000+', source:'Demo', verified:true },
    { company:'HDFC Bank', contact:'Vikram Sinha', title:'Manager', industry:'Financial Services', location:'Mumbai, '+location, email:'v.sinha@hdfcbank.com', phone:'+91 22-555-0707', companySize:'150000+', source:'Demo', verified:false },
    { company:'Tata Steel', contact:'Pradeep Nair', title:'Director Manufacturing', industry:'Manufacturing', location:'Mumbai, '+location, email:'p.nair@tatasteel.com', phone:'+91 22-555-1010', companySize:'50000+', source:'Demo', verified:true },
    { company:'L&T Construction', contact:'Anand Rajan', title:'Chief Executive Officer', industry:'Construction', location:'Mumbai, '+location, email:'a.rajan@lntecc.com', phone:'+91 22-555-0909', companySize:'50000+', source:'Demo', verified:true },
  ];
}
