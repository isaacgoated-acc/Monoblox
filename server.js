require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const { createClient } = require('@supabase/supabase-js');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

function auth(req, res, next) {
  const token = req.cookies.monoblox_session;
  if (!token) return res.status(401).json({ error: 'Not logged in' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch (err) {
    res.status(401).json({ error: 'Invalid session' });
  }
}

// --- REGISTER & LOGIN ---
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password || username.length < 3 || username.length > 20) {
    return res.status(400).json({ error: 'Username must be 3-20 characters.' });
  }
  const password_hash = await bcrypt.hash(password, 10);
  const { data, error } = await supabase
    .from('users')
    .insert([{ username: username.trim(), password_hash, monos: 100 }])
    .select('id, username, monos, is_verified, is_premium, premium_tier, avatar_type, is_admin')
    .single();

  if (error) {
    console.error('Register error:', error);
    if (error.code === '23505') return res.status(400).json({ error: 'Username already taken.' });
    return res.status(400).json({ error: 'Database error: ' + error.message });
  }

  const token = jwt.sign({ id: data.id, username: data.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.cookie('monoblox_session', token, { httpOnly: true, sameSite: 'lax' });
  res.json({ user: data });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const { data: user, error } = await supabase.from('users').select('*').eq('username', username.trim()).single();
  if (error || !user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  const token = jwt.sign({ id: user.id, username: user.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.cookie('monoblox_session', token, { httpOnly: true, sameSite: 'lax' });
  delete user.password_hash;
  res.json({ user });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('monoblox_session');
  res.json({ success: true });
});

// --- PROFILE & DAILY MONOS ---
app.get('/api/me', auth, async (req, res) => {
  const { data: user } = await supabase.from('users').select('*').eq('id', req.user.id).single();
  if (!user) return res.status(404).json({ error: 'User not found' });
  delete user.password_hash;

  const { count: followers } = await supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', user.id);
  const { count: following } = await supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', user.id);
  const { data: inventory } = await supabase.from('user_inventory').select('*, assets(*)').eq('user_id', user.id);

  res.json({ user, followers: followers || 0, following: following || 0, inventory: inventory || [] });
});

app.post('/api/daily-monos', auth, async (req, res) => {
  const { data: user } = await supabase.from('users').select('*').eq('id', req.user.id).single();
  const last = user.last_stipend ? new Date(user.last_stipend).getTime() : 0;
  const hoursPassed = (Date.now() - last) / (1000 * 60 * 60);
  if (hoursPassed < 20) {
    return res.status(400).json({ error: 'Come back later for your next daily Monos stipend!' });
  }
  const reward = user.is_premium ? 100 : 25;
  const newMonos = Number(user.monos) + reward;
  await supabase.from('users').update({ monos: newMonos, last_stipend: new Date().toISOString() }).eq('id', user.id);
  await supabase.from('monos_transactions').insert([{ receiver_id: user.id, amount: reward, reason: 'Daily Monos Stipend' }]);
  res.json({ success: true, reward, monos: newMonos });
});

// --- MEMBERS DIRECTORY & FOLLOW SYSTEM ---
app.get('/api/users', async (req, res) => {
  const { data } = await supabase
    .from('users')
    .select('id, username, is_verified, is_premium, premium_tier, bio, created_at')
    .order('id', { ascending: true })
    .limit(50);
  res.json({ users: data || [] });
});

app.post('/api/follow/:targetId', auth, async (req, res) => {
  const targetId = parseInt(req.params.targetId, 10);
  const { error } = await supabase.from('follows').insert([{ follower_id: req.user.id, following_id: targetId }]);
  if (error) return res.status(400).json({ error: 'Already following or invalid Monobloxian.' });
  res.json({ success: true });
});

app.delete('/api/follow/:targetId', auth, async (req, res) => {
  const targetId = parseInt(req.params.targetId, 10);
  await supabase.from('follows').delete().eq('follower_id', req.user.id).eq('following_id', targetId);
  res.json({ success: true });
});

// --- AVATAR CUSTOMIZER (R6/R15, BODY COLORS & EQUIP) ---
app.post('/api/avatar/settings', auth, async (req, res) => {
  const { avatar_type, head_color, torso_color, left_arm_color, right_arm_color, left_leg_color, right_leg_color } = req.body;
  const updates = {};
  if (avatar_type === 'R6' || avatar_type === 'R15') updates.avatar_type = avatar_type;
  if (head_color) updates.head_color = head_color;
  if (torso_color) updates.torso_color = torso_color;
  if (left_arm_color) updates.left_arm_color = left_arm_color;
  if (right_arm_color) updates.right_arm_color = right_arm_color;
  if (left_leg_color) updates.left_leg_color = left_leg_color;
  if (right_leg_color) updates.right_leg_color = right_leg_color;

  const { data, error } = await supabase.from('users').update(updates).eq('id', req.user.id).select().single();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ user: data });
});

app.post('/api/avatar/equip/:assetId', auth, async (req, res) => {
  const assetId = parseInt(req.params.assetId, 10);
  const { equip } = req.body;
  const { error } = await supabase.from('user_inventory').update({ is_equipped: Boolean(equip) }).eq('user_id', req.user.id).eq('asset_id', assetId);
  if (error) return res.status(400).json({ error: error.message });
  res.json({ success: true });
});

// --- GAMES & CATALOG ---
app.get('/api/games', async (req, res) => {
  const { data } = await supabase.from('assets').select('*').eq('asset_type', 'Place').order('id', { ascending: true });
  res.json({ games: data || [] });
});

app.get('/api/catalog', async (req, res) => {
  const { data } = await supabase.from('assets').select('*').eq('is_for_sale', true).neq('asset_type', 'Place').order('id', { ascending: false });
  res.json({ assets: data || [] });
});

app.post('/api/catalog/buy/:assetId', auth, async (req, res) => {
  const assetId = parseInt(req.params.assetId, 10);
  const { data: user } = await supabase.from('users').select('*').eq('id', req.user.id).single();
  const { data: asset } = await supabase.from('assets').select('*').eq('id', assetId).single();

  if (!asset || !asset.is_for_sale) return res.status(404).json({ error: 'Item not for sale.' });
  if (asset.is_premium_only && !user.is_premium) return res.status(403).json({ error: 'Monoblox Premium required!' });
  if (user.monos < asset.price_monos) return res.status(400).json({ error: 'Not enough Monos!' });

  const { error: invErr } = await supabase.from('user_inventory').insert([{ user_id: user.id, asset_id: asset.id }]);
  if (invErr) return res.status(400).json({ error: 'You already own this item.' });

  const newBalance = Number(user.monos) - Number(asset.price_monos);
  await supabase.from('users').update({ monos: newBalance }).eq('id', user.id);
  await supabase.from('monos_transactions').insert([{ sender_id: user.id, receiver_id: asset.creator_id || null, amount: asset.price_monos, reason: 'Bought ' + asset.name }]);
  res.json({ success: true, monos: newBalance });
});

// --- ADMIN PANEL ENDPOINTS ---
app.post('/api/admin/asset', auth, async (req, res) => {
  const { data: me } = await supabase.from('users').select('is_admin').eq('id', req.user.id).single();
  if (!me || !me.is_admin) return res.status(403).json({ error: 'Admin only.' });

  const { name, description, asset_type, price_monos, is_premium_only, file_url } = req.body;
  const { data, error } = await supabase.from('assets').insert([{
    creator_id: req.user.id,
    name,
    description: description || '',
    asset_type: asset_type || 'Hat',
    price_monos: parseInt(price_monos || '0', 10),
    is_for_sale: asset_type !== 'Place',
    is_premium_only: Boolean(is_premium_only),
    file_url: file_url || null
  }]).select().single();

  if (error) return res.status(400).json({ error: error.message });
  res.json({ asset: data });
});

app.post('/api/admin/user', auth, async (req, res) => {
  const { data: me } = await supabase.from('users').select('is_admin').eq('id', req.user.id).single();
  if (!me || !me.is_admin) return res.status(403).json({ error: 'Admin only.' });

  const { target_id, add_monos, is_verified, is_premium, premium_tier } = req.body;
  const { data: target } = await supabase.from('users').select('*').eq('id', target_id).single();
  if (!target) return res.status(404).json({ error: 'Target user not found.' });

  const updates = {
    monos: Number(target.monos) + parseInt(add_monos || '0', 10),
    is_verified: Boolean(is_verified),
    is_premium: Boolean(is_premium),
    premium_tier: premium_tier || 'None'
  };
  await supabase.from('users').update(updates).eq('id', target_id);
  res.json({ success: true });
});

// --- 2018 CLIENT & RCCSERVICE ENDPOINTS ---
app.get('/v1/users/:userId/currency', async (req, res) => {
const { data: user } = await supabase.from('users').select('monos').eq('id', req.params.userId).single();
res.json({ robux: user ? Number(user.monos) : 0 });
});
app.get('/Asset/', async (req, res) => {
const { data: asset } = await supabase.from('assets').select('file_url').eq('id', req.query.id).single();
if (!asset || !asset.file_url) return res.status(404).send('Asset not found');
res.redirect(asset.file_url);
});
app.get('/Asset/BodyColors.ashx', async (req, res) => {
const { data: u } = await supabase.from('users').select('*').eq('id', req.query.userId || 1).single();
const c = u || { head_color: 24, torso_color: 23, left_arm_color: 24, right_arm_color: 24, left_leg_color: 119, right_leg_color: 119 };
res.set('Content-Type', 'application/xml');
res.send(
'' +
'' +
'' + c.head_color + '' +
'' + c.left_arm_color + '' +
'' + c.left_leg_color + '' +
'' + c.right_arm_color + '' +
'' + c.right_leg_color + '' +
'' + c.torso_color + '' +
''
);
});
app.get('/v1/avatar-fetch/', async (req, res) => {
const userId = req.query.userId || 1;
const baseUrl = req.protocol + '://' + req.get('host');
const { data: u } = await supabase.from('users').select('*').eq('id', userId).single();
const { data: equipped } = await supabase.from('user_inventory').select('asset_id').eq('user_id', userId).eq('is_equipped', true);
res.json({
resolvedAvatarType: (u && u.avatar_type) ? u.avatar_type : 'R6',
accessoryVersionIds: (equipped || []).map(function(i) { return i.asset_id; }),
equippedGearVersionIds: [],
backpackGearVersionIds: [],
bodyColorsUrl: baseUrl + '/Asset/BodyColors.ashx?userId=' + userId,
scales: {
height: Number((u && u.height_scale) || 1.0),
width: Number((u && u.width_scale) || 1.0),
head: Number((u && u.head_scale) || 1.0),
depth: Number((u && u.width_scale) || 1.0),
proportion: Number((u && u.proportion_scale) || 0.0),
bodyType: Number((u && u.body_type_scale) || 0.0)
}
});
});
app.get('/game/PlaceLauncher.ashx', auth, (req, res) => {
const baseUrl = req.protocol + '://' + req.get('host');
res.json({
jobId: 'monoblox-2018-main',
status: 2,
joinScriptUrl: baseUrl + '/game/Join.ashx?userId=' + req.user.id,
authenticationUrl: baseUrl + '/Login/Negotiate.ashx',
authenticationTicket: 'monoblox-ticket'
});
});
app.get('/game/Join.ashx', async (req, res) => {
const { data: user } = await supabase.from('users').select('*').eq('id', req.query.userId || 1).single();
const baseUrl = req.protocol + '://' + req.get('host');
const membershipMap = { MonoPlus: 'BuildersClub', MonoPro: 'TurboBuildersClub', MonoElite: 'OutrageousBuildersClub', Premium: 'OutrageousBuildersClub', OBC: 'OutrageousBuildersClub' };
const membership = (user && user.is_premium) ? (membershipMap[user.premium_tier] || 'BuildersClub') : 'None';
const joinData = {
ClientPort: 0,
MachineAddress: process.env.GAME_SERVER_IP,
ServerPort: parseInt(process.env.GAME_SERVER_PORT || '53640', 10),
PingUrl: '',
PingInterval: 30,
UserName: user ? user.username : 'Monobloxian',
SeleniumTestMode: false,
UserId: user ? user.id : 1,
SuperSafeChat: false,
CharacterAppearance: baseUrl + '/v1/avatar-fetch/?userId=' + (user ? user.id : 1),
ClientTicket: '',
GameId: 'monoblox-place-1',
PlaceId: 1,
MeasurementUrl: '',
WaitingForCharacterGuid: '26eb3e21-aa80-475b-a777-b43c3ea5f7d2',
BaseUrl: baseUrl + '/',
ChatStyle: 'ClassicAndBubble',
VendorId: 0,
ScreenShotInfo: '',
VideoInfo: '',
CreatorId: 1,
CreatorTypeEnum: 'User',
MembershipType: membership,
AccountAge: 365,
CookieStoreFirstTimePlayKey: 'rbx_evt_ftp',
CookieStoreEnabled: true,
IsRobloxPlace: false,
GenerateTeleportJoin: false,
IsUnknownOrUnder13: false,
SessionId: 'monoblox-session',
DataCenterId: 0,
UniverseId: 1,
BrowserTrackerId: 0,
UsePortraitMode: false,
FollowUserId: 0
};
res.send('\r\n' + JSON.stringify(joinData));
});
const port = process.env.PORT || 3000;
app.listen(port, function() {
console.log('Monoblox live on port ' + port);
});

---

### 4. Complete Updated `public/index.html` (With `/images/Monoblox.png` & Zero Backticks)
Upload your **`Monoblox.png`** into `public/images/Monoblox.png` on GitHub, and replace `public/index.html` with this:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Monoblox - Classic 2018 Revival</title>
  <link rel="stylesheet" href="style.css" />
  <style>
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand img { height: 34px; width: auto; border-radius: 4px; }
    .badge-verified { background: #00a2ff; color: #fff; font-size: 11px; padding: 2px 7px; border-radius: 10px; margin-left: 6px; }
    .badge-premium { background: #f5a623; color: #000; font-size: 11px; padding: 2px 7px; border-radius: 4px; font-weight: bold; margin-left: 6px; }
    .tabs { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
    .tabs button { background: #555; }
    .tabs button.active { background: #0074bd; }
    .row { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin: 10px 0; }
    select { padding: 7px; border-radius: 3px; border: 1px solid #ccc; }
    .logout-btn { background: #d9534f; padding: 6px 10px; font-size: 12px; margin-left: 8px; }
  </style>
</head>
<body>
  <div class="navbar">
    <div class="brand">
      <img src="/images/Monoblox.png" alt="Monoblox Logo" onerror="this.style.display='none'" />
      <h1>MONOBLOX</h1>
    </div>
    <div id="user-bar">Welcome, Monobloxian</div>
  </div>

  <div class="container">
    <!-- Login / Register -->
    <div id="auth-box" class="card">
      <div style="text-align:center; margin-bottom:14px;">
        <img src="/images/Monoblox.png" alt="Monoblox" style="height:64px;" onerror="this.style.display='none'" />
        <h2>Join Monoblox</h2>
        <p style="color:#666;">Create a free account and receive <strong>100 Monos</strong> instantly!</p>
      </div>
      <div style="text-align:center;">
        <input id="username" placeholder="Username (3-20 chars)" />
        <input id="password" type="password" placeholder="Password" />
        <button onclick="authAction('login')">Login</button>
        <button class="secondary" onclick="authAction('register')">Sign Up</button>
        <p id="auth-msg" style="color:red; margin-top:10px;"></p>
      </div>
    </div>

    <!-- Main Dashboard -->
    <div id="dashboard" style="display:none;">
      <div class="card">
        <h2 id="welcome-text">Welcome!</h2>
        <p id="social-stats" style="color:#555; margin: 6px 0 12px;">0 Followers • 0 Following</p>
        <button onclick="launchGame()">▶ Play Monoblox 2018</button>
        <button class="secondary" onclick="claimDaily()">★ Claim Daily Monos</button>
      </div>

      <div class="tabs">
        <button id="tab-games" class="active" onclick="showTab('games')">Games</button>
        <button id="tab-catalog" onclick="showTab('catalog')">Catalog</button>
        <button id="tab-avatar" onclick="showTab('avatar')">Avatar & R6/R15</button>
        <button id="tab-members" onclick="showTab('members')">Members</button>
        <button id="tab-admin" style="display:none; background:#8e44ad;" onclick="showTab('admin')">Admin Panel</button>
      </div>

      <!-- Games Tab -->
      <div id="panel-games" class="card">
        <h3>Monoblox Games</h3>
        <div id="games-grid" class="grid">Loading games...</div>
      </div>

      <!-- Catalog Tab -->
      <div id="panel-catalog" class="card" style="display:none;">
        <h3>Monoblox Catalog</h3>
        <div id="catalog-grid" class="grid">Loading items...</div>
      </div>

      <!-- Avatar & R6/R15 Editor Tab -->
      <div id="panel-avatar" class="card" style="display:none;">
        <h3>Avatar Customizer</h3>
        <div class="row">
          <label><strong>Rig Type:</strong></label>
          <select id="avatar-type">
            <option value="R6">R6 (Classic 2018)</option>
            <option value="R15">R15 (Jointed)</option>
          </select>

          <label><strong>Head/Arms Color:</strong></label>
          <select id="skin-color">
            <option value="24">Bright Yellow (Classic)</option>
            <option value="1">White</option>
            <option value="1001">Institutional White</option>
            <option value="12">Light Orange</option>
            <option value="18">Nougat</option>
            <option value="217">Brown</option>
          </select>

          <label><strong>Torso Color:</strong></label>
          <select id="torso-color">
            <option value="23">Bright Blue</option>
            <option value="21">Bright Red</option>
            <option value="37">Bright Green</option>
            <option value="26">Black</option>
            <option value="194">Medium Stone Grey</option>
          </select>

          <label><strong>Legs Color:</strong></label>
          <select id="legs-color">
            <option value="119">Br. Yellowish Green</option>
            <option value="26">Black</option>
            <option value="23">Bright Blue</option>
            <option value="199">Dark Stone Grey</option>
          </select>

          <button onclick="saveAvatar()">Save Body</button>
        </div>

        <hr style="margin:16px 0; border:0; border-top:1px solid #eee;" />
        <h4>Your Inventory (Click to Wear / Remove)</h4>
        <div id="inventory-grid" class="grid">No items yet.</div>
      </div>

      <!-- Members Directory & Follow Tab -->
      <div id="panel-members" class="card" style="display:none;">
        <h3>Monobloxians Directory</h3>
        <div id="members-grid" class="grid">Loading players...</div>
      </div>

      <!-- Admin Panel Tab -->
      <div id="panel-admin" class="card" style="display:none;">
        <h3>Admin: Create Catalog Item or Game</h3>
        <div class="row">
          <input id="adm-name" placeholder="Item / Game Name" />
          <select id="adm-type">
            <option value="Hat">Hat</option>
            <option value="Hair">Hair</option>
            <option value="Shirt">Shirt</option>
            <option value="Pants">Pants</option>
            <option value="Face">Face</option>
            <option value="Place">Place (Game)</option>
          </select>
          <input id="adm-price" type="number" placeholder="Price in Monos" />
          <input id="adm-url" placeholder="Supabase File URL (.rbxm/.rbxl)" />
          <label><input type="checkbox" id="adm-prem" /> Premium Only</label>
          <button onclick="createAsset()">Publish</button>
        </div>

        <hr style="margin:16px 0; border:0; border-top:1px solid #eee;" />
        <h3>Admin: Grant Monos, Verified & Premium</h3>
        <div class="row">
          <input id="adm-uid" type="number" placeholder="User ID" />
          <input id="adm-monos" type="number" placeholder="Add Monos (e.g. 500)" />
          <select id="adm-tier">
            <option value="None">No Premium</option>
            <option value="MonoPlus">MonoPlus</option>
            <option value="MonoPro">MonoPro</option>
            <option value="MonoElite">MonoElite</option>
          </select>
          <label><input type="checkbox" id="adm-ver" /> Verified</label>
          <button onclick="updateUser()">Update Player</button>
        </div>
      </div>
    </div>
  </div>

  <script>
    function showTab(name) {
      ['games', 'catalog', 'avatar', 'members', 'admin'].forEach(function(t) {
        document.getElementById('panel-' + t).style.display = (t === name) ? 'block' : 'none';
        document.getElementById('tab-' + t).className = (t === name) ? 'active' : '';
      });
    }

    async function authAction(type) {
      const username = document.getElementById('username').value;
      const password = document.getElementById('password').value;
      const res = await fetch('/api/' + type, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (data.error) {
        document.getElementById('auth-msg').innerText = data.error;
        return;
      }
      loadUser();
    }

    async function logout() {
      await fetch('/api/logout', { method: 'POST' });
      location.reload();
    }

    async function loadUser() {
      const res = await fetch('/api/me');
      if (!res.ok) return;
      const { user, followers, following, inventory } = await res.json();

      document.getElementById('auth-box').style.display = 'none';
      document.getElementById('dashboard').style.display = 'block';
      if (user.is_admin) document.getElementById('tab-admin').style.display = 'inline-block';

      const verifiedHtml = user.is_verified ? '<span class="badge-verified">✔ Verified</span>' : '';
      const premiumHtml = user.is_premium ? '<span class="badge-premium">★ ' + user.premium_tier + '</span>' : '';

      document.getElementById('welcome-text').innerHTML = 'Hello, ' + user.username + ' (#' + user.id + ') ' + verifiedHtml + premiumHtml;
      document.getElementById('social-stats').innerText = followers + ' Followers • ' + following + ' Following';
      document.getElementById('user-bar').innerHTML =
        '<span>' + user.username + '</span> <span class="monos-badge">M$ ' + user.monos + ' Monos</span>' +
        '<button class="logout-btn" onclick="logout()">Logout</button>';

      document.getElementById('avatar-type').value = user.avatar_type || 'R6';
      document.getElementById('skin-color').value = user.head_color || 24;
      document.getElementById('torso-color').value = user.torso_color || 23;
      document.getElementById('legs-color').value = user.left_leg_color || 119;

      const invGrid = document.getElementById('inventory-grid');
      if (!inventory.length) {
        invGrid.innerHTML = '<p>You do not own any items yet.</p>';
      } else {
        invGrid.innerHTML = inventory.map(function(i) {
          return '<div class="item">' +
'' + i.assets.name + '' +
'' + i.assets.asset_type + '' +
'' +
(i.is_equipped ? 'Wearing (Unequip)' : 'Wear') +
'';
}).join('');
}
}
async function loadGames() {
const res = await fetch('/api/games');
const { games } = await res.json();
const grid = document.getElementById('games-grid');
if (!games.length) {
grid.innerHTML = 'No games published yet.';
return;
}
grid.innerHTML = games.map(function(g) {
return '' +
'' + g.name + '' +
'' + (g.description || 'Classic 2018 Place') + '' +
'▶ Play';
}).join('');
}
async function loadCatalog() {
const res = await fetch('/api/catalog');
const { assets } = await res.json();
const grid = document.getElementById('catalog-grid');
if (!assets.length) {
grid.innerHTML = 'No items in catalog yet.';
return;
}
grid.innerHTML = assets.map(function(a) {
const prem = a.is_premium_only ? '★' : '';
return '' +
'' + a.name + ' ' + prem + '' +
'' + a.asset_type + '' +
'M$ ' + a.price_monos + ' Monos' +
'Buy';
}).join('');
}
async function loadMembers() {
const res = await fetch('/api/users');
const { users } = await res.json();
const grid = document.getElementById('members-grid');
grid.innerHTML = users.map(function(u) {
const ver = u.is_verified ? '✔' : '';
const prem = u.is_premium ? '★' : '';
return '' +
'' + u.username + ' ' + ver + prem + '' +
'ID #' + u.id + '' +
'Follow ' +
'Unfollow';
}).join('');
}
async function claimDaily() {
const res = await fetch('/api/daily-monos', { method: 'POST' });
const data = await res.json();
if (data.error) return alert(data.error);
alert('You claimed ' + data.reward + ' Monos!');
loadUser();
}
async function buyItem(id) {
const res = await fetch('/api/catalog/buy/' + id, { method: 'POST' });
const data = await res.json();
if (data.error) return alert(data.error);
alert('Purchased!');
loadUser();
}
async function toggleEquip(assetId, equip) {
const res = await fetch('/api/avatar/equip/' + assetId, {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ equip })
});
const data = await res.json();
if (data.error) return alert(data.error);
loadUser();
}
async function saveAvatar() {
const skin = parseInt(document.getElementById('skin-color').value, 10);
const torso = parseInt(document.getElementById('torso-color').value, 10);
const legs = parseInt(document.getElementById('legs-color').value, 10);
const avatar_type = document.getElementById('avatar-type').value;
const res = await fetch('/api/avatar/settings', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
avatar_type,
head_color: skin, left_arm_color: skin, right_arm_color: skin,
torso_color: torso,
left_leg_color: legs, right_leg_color: legs
})
});
if (res.ok) alert('Avatar updated!');
}
async function followAction(targetId, method) {
const res = await fetch('/api/follow/' + targetId, { method });
const data = await res.json();
if (data.error) return alert(data.error);
alert(method === 'POST' ? 'Followed!' : 'Unfollowed!');
loadUser();
}
async function createAsset() {
const res = await fetch('/api/admin/asset', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
name: document.getElementById('adm-name').value,
asset_type: document.getElementById('adm-type').value,
price_monos: document.getElementById('adm-price').value,
file_url: document.getElementById('adm-url').value,
is_premium_only: document.getElementById('adm-prem').checked
})
});
const data = await res.json();
if (data.error) return alert(data.error);
alert('Published!');
loadCatalog();
loadGames();
}
async function updateUser() {
const tier = document.getElementById('adm-tier').value;
const res = await fetch('/api/admin/user', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
target_id: document.getElementById('adm-uid').value,
add_monos: document.getElementById('adm-monos').value,
is_verified: document.getElementById('adm-ver').checked,
is_premium: tier !== 'None',
premium_tier: tier
})
});
const data = await res.json();
if (data.error) return alert(data.error);
alert('Player updated!');
loadUser();
loadMembers();
}
function launchGame() {
window.location.href = 'monoblox-player://1+launchmode:play+placelauncherurl:' + window.location.origin + '/game/PlaceLauncher.ashx';
}
loadUser();
loadGames();
loadCatalog();
loadMembers();
