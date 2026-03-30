// ─── Supabase Config ──────────────────────────────────────────────
const SUPABASE_URL  = 'https://gmelpjnnnsbregowqcud.supabase.co';
const SUPABASE_KEY  = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdtZWxwam5ubnNicmVnb3dxY3VkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ4ODU4ODAsImV4cCI6MjA5MDQ2MTg4MH0.dFM4ii-DHbgYCR4lmlAcZ9Yb6U6WZgltwz1ZfeojOPk';
const FUNCTION_URL  = `${SUPABASE_URL}/functions/v1/place-pixel`;
const COOLDOWN_MS   = 60_000;

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// ─── State ────────────────────────────────────────────────────────
const colors = ['black', 'red', 'blue', 'green', 'yellow', 'orange', 'purple', 'pink', 'brown'];
const colorMap = {};
let selectedColor    = null;
let selectedColorRgb = null;
let currentUser      = null;
let cooldownEnd      = null;
let cooldownTimer    = null;
let authMode         = 'login';
let cellEls          = [];

// ─── DOM Refs ─────────────────────────────────────────────────────
const authOverlay   = document.getElementById('authOverlay');
const appEl         = document.getElementById('app');
const authEmail     = document.getElementById('authEmail');
const authPassword  = document.getElementById('authPassword');
const authError     = document.getElementById('authError');
const authSubmit    = document.getElementById('authSubmit');
const userEmailEl   = document.getElementById('userEmail');
const cooldownFill  = document.getElementById('cooldownFill');
const cooldownLabel = document.getElementById('cooldownLabel');
const grid          = document.getElementById('canvasGrid');

// ─── Auth UI ──────────────────────────────────────────────────────
function switchTab(mode) {
  authMode = mode;
  document.getElementById('tabLogin').classList.toggle('active', mode === 'login');
  document.getElementById('tabSignup').classList.toggle('active', mode === 'signup');
  document.getElementById('authSubmit').textContent = mode === 'login' ? 'Sign In' : 'Create Account';
  authError.textContent = '';
}

async function handleAuth() {
  const email    = authEmail.value.trim();
  const password = authPassword.value;
  authError.textContent = '';
  authSubmit.disabled = true;
  authSubmit.textContent = '...';

  let error;
  if (authMode === 'login') {
    ({ error } = await supabase.auth.signInWithPassword({ email, password }));
  } else {
    ({ error } = await supabase.auth.signUp({ email, password }));
  }

  authSubmit.disabled = false;
  authSubmit.textContent = authMode === 'login' ? 'Sign In' : 'Create Account';

  if (error) {
    authError.textContent = error.message;
  }
}

async function signOut() {
  await supabase.auth.signOut();
}

// Enter key submits auth form
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !authOverlay.classList.contains('hidden')) {
    handleAuth();
  }
});

// ─── Session Listener ─────────────────────────────────────────────
supabase.auth.onAuthStateChange(async (event, session) => {
  if (session?.user) {
    currentUser = session.user;
    authOverlay.classList.add('hidden');
    appEl.classList.remove('hidden');
    userEmailEl.textContent = currentUser.email;
    await initApp(session);
  } else {
    currentUser = null;
    authOverlay.classList.remove('hidden');
    appEl.classList.add('hidden');
    clearCooldownTimer();
  }
});

// ─── App Init ─────────────────────────────────────────────────────
async function initApp(session) {
  buildGrid();
  buildColorMap();
  selectColor('black');
  await loadCells();
  await loadCooldown(session);
  subscribeRealtime();
}

function buildGrid() {
  grid.innerHTML = '';
  cellEls = [];
  for (let i = 0; i < 400; i++) {
    const cell = document.createElement('div');
    cell.classList.add('cell');
    cell.addEventListener('click', () => placePixel(i, cell));
    grid.appendChild(cell);
    cellEls.push(cell);
  }
}

function buildColorMap() {
  colors.forEach((name) => {
    const id  = 'legend' + name.charAt(0).toUpperCase() + name.slice(1);
    const btn = document.getElementById(id);
    if (!btn) return;
    const rgb = window.getComputedStyle(btn).backgroundColor;
    colorMap[name] = { btn, rgb };
    btn.addEventListener('click', () => selectColor(name));
  });
}

function selectColor(name) {
  selectedColor    = name;
  selectedColorRgb = colorMap[name]?.rgb;

  // Update button highlights
  colors.forEach((c) => colorMap[c]?.btn?.classList.remove('selected'));
  colorMap[name]?.btn?.classList.add('selected');
}

// Keyboard shortcuts 1-9
window.addEventListener('keydown', (e) => {
  if (authOverlay && !authOverlay.classList.contains('hidden')) return;
  const k = parseInt(e.key);
  if (k >= 1 && k <= colors.length) selectColor(colors[k - 1]);
});

// ─── Load Grid from Supabase ──────────────────────────────────────
async function loadCells() {
  const { data, error } = await supabase
    .from('cells')
    .select('id, color')
    .order('id');

  if (error) { console.error('Load error:', error); return; }

  data.forEach(({ id, color }) => {
    if (cellEls[id]) cellEls[id].style.backgroundColor = color;
  });
}

// ─── Realtime Subscription ────────────────────────────────────────
function subscribeRealtime() {
  supabase
    .channel('cells-changes')
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'cells' },
      (payload) => {
        const { id, color } = payload.new;
        if (cellEls[id]) {
          cellEls[id].style.backgroundColor = color;
          cellEls[id].classList.remove('placing');
          void cellEls[id].offsetWidth; // force reflow for animation replay
          cellEls[id].classList.add('placing');
        }
      }
    )
    .subscribe();
}

// ─── Cooldown ─────────────────────────────────────────────────────
async function loadCooldown(session) {
  const { data } = await supabase
    .from('cooldowns')
    .select('last_placed_at')
    .eq('user_id', session.user.id)
    .single();

  if (data?.last_placed_at) {
    const last = new Date(data.last_placed_at).getTime();
    const end  = last + COOLDOWN_MS;
    if (end > Date.now()) {
      setCooldown(end);
    }
  }
  updateCooldownUI();
}

function setCooldown(endTs) {
  cooldownEnd = endTs;
  clearCooldownTimer();
  cooldownTimer = setInterval(updateCooldownUI, 500);
}

function clearCooldownTimer() {
  if (cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null; }
  cooldownEnd = null;
}

function updateCooldownUI() {
  if (!cooldownEnd || Date.now() >= cooldownEnd) {
    cooldownFill.style.width = '100%';
    cooldownFill.classList.remove('cooling');
    cooldownLabel.textContent = 'Ready to place!';
    if (cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null; }
    return;
  }

  const remaining  = cooldownEnd - Date.now();
  const pct        = ((COOLDOWN_MS - remaining) / COOLDOWN_MS) * 100;
  const secs       = Math.ceil(remaining / 1000);

  cooldownFill.style.width    = `${pct}%`;
  cooldownFill.classList.add('cooling');
  cooldownLabel.textContent   = `Next pixel in ${secs}s`;
}

// ─── Place Pixel ──────────────────────────────────────────────────
async function placePixel(cellId, cellEl) {
  if (!currentUser) return;

  if (cooldownEnd && Date.now() < cooldownEnd) {
    const secs = Math.ceil((cooldownEnd - Date.now()) / 1000);
    cooldownLabel.textContent = `⏳ Wait ${secs}s`;
    return;
  }

  if (!selectedColorRgb) return;

  const { data: { session } } = await supabase.auth.getSession();

  const res = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ cellId, color: selectedColorRgb }),
  });

  const body = await res.json();

  if (!res.ok) {
    if (res.status === 429 && body.remainingSeconds) {
      const endTs = Date.now() + body.remainingSeconds * 1000;
      setCooldown(endTs);
      updateCooldownUI();
    } else {
      cooldownLabel.textContent = body.error || 'Something went wrong';
    }
    return;
  }

  // Optimistically update local cell
  cellEl.style.backgroundColor = selectedColorRgb;

  // Start cooldown
  setCooldown(Date.now() + COOLDOWN_MS);
  updateCooldownUI();
}
