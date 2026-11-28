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
app.use('/images', express.static(path.join(__dirname, 'images')));

// Role Hierarchy: user (0) < moderator (1) < admin (2) < owner (3)
const ROLE_LEVEL = { user: 0, moderator: 1, admin: 2, owner: 3 };

function getRoleLevel(u) {
  if (!u) return 0;
  if (u.staff_role && ROLE_LEVEL[u.staff_role] !== undefined) return ROLE_LEVEL[u.staff_role];
  return u.is_admin ? 2 : 0;
}

// Simple In-Memory Rate Limiter for Staff & Auth Endpoints
const rateBuckets = new Map();
function rateLimit(maxHits, windowMs) {
  return function(req, res, next) {
    const key = (req.user ? 'u:' + req.user.id : 'ip:' + req.ip) + ':' + req.path;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || { count: 0, reset: now + windowMs };
    if (now > bucket.reset) {
      bucket.count = 0;
      bucket.reset = now + windowMs;
    }
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (bucket.count > maxHits) {
      logAudit(req.user ? req.user.id : null, req.user ? req.user.username : req.ip, 'unknown', 'RATE_LIMIT_TRIGGERED', req.path, 'Exceeded ' + maxHits + ' requests', true);
      return res.status(429).json({ error: 'Rate limit exceeded. Slow down.' });
    }
    next();
  };
}

async function logAudit(actorId, actorUsername, actorRole, action, targetLabel, details, isAlert) {
  try {
    await supabase.from('audit_logs').insert([{
      actor_id: actorId || null,
      actor_username: actorUsername || 'System',
      actor_role: actorRole || 'system',
      action: action,
      target_label: targetLabel || '',
      details: details || '',
      is_alert: Boolean(isAlert)
    }]);
  } catch (e) {
    console.error('Audit log failed:', e.message);
  }
}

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

// Server-Side Role Middleware (Never trust client UI alone)
function requireStaff(minRole) {
  return async function(req, res, next) {
    const { data: u } = await supabase.from('users').select('*').eq('id', req.user.id).single();
    const level = getRoleLevel(u);
    const required = ROLE_LEVEL[minRole] || 1;
    if (!u || level < required) {
      await logAudit(req.user.id, req.user.username, u ? u.staff_role : 'user', 'UNAUTHORIZED_STAFF_ATTEMPT', req.path, 'Required: ' + minRole, true);
      return res.status(403).json({ error: 'Permission denied. Requires ' + minRole + ' role.' });
    }
    req.staffUser = u;
    next();
  };
}

function setSessionCookie(res, token) {
  res.cookie('monoblox_session', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

app.get('/api/health', async (req, res) => {
  const { error } = await supabase.from('users').select('id').limit(1);
  if (error) return res.status(500).json({ ok: false, supabaseError: error.message });
  res.json({ ok: true, message: 'Monoblox & Supabase connected!' });
});

// --- AUTH ---
app.post('/api/register', rateLimit(5, 60000), async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password || username.trim().length < 3 || username.trim().length > 20) {
      return res.status(400).json({ error: 'Username must be 3-20 characters.' });
    }
    const password_hash = await bcrypt.hash(password, 10);
    const { data, error } = await supabase
      .from('users')
      .insert([{ username: username.trim(), password_hash, monos: 100 }])
      .select('id, username, monos, is_verified, is_premium, premium_tier, avatar_type, is_admin, staff_role')
      .single();

    if (error) {
      if (error.code === '23505') return res.status(400).json({ error: 'Username already taken.' });
      return res.status(400).json({ error: 'Supabase error: ' + error.message });
    }

    const token = jwt.sign({ id: data.id, username: data.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
    setSessionCookie(res, token);
    res.json({ user: data });
  } catch (err) {
    res.status(500).json({ error: 'Server error: ' + err.message });
  }
});

app.post('/api/login', rateLimit(10, 60000), async (req, res) => {
  const { username, password } = req.body;
  const { data: user, error } = await supabase.from('users').select('*').eq('username', username.trim()).single();
  if (error || !user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  if (user.is_banned) {
    return res.status(403).json({ error: 'Account banned: ' + (user.ban_reason || 'Violation of Monoblox rules.') });
  }
  const token = jwt.sign({ id: user.id, username: user.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
  setSessionCookie(res, token);
  delete user.password_hash;
  res.json({ user });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('monoblox_session');
  res.json({ success: true });
});

app.get('/api/me', auth, async (req, res) => {
  const { data: user } = await supabase.from('users').select('*').eq('id', req.user.id).single();
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.is_banned) {
    res.clearCookie('monoblox_session');
    return res.status(403).json({ error: 'Account banned.' });
  }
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

// --- MEMBERS & FOLLOW ---
app.get('/api/users', async (req, res) => {
  const { data } = await supabase.from('users').select('id, username, is_verified, is_premium, premium_tier, staff_role, is_banned, bio, created_at').order('id', { ascending: true }).limit(100);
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

// --- AVATAR & OUTFITS ---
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

app.get('/api/outfits', auth, async (req, res) => {
  const { data } = await supabase.from('user_outfits').select('*').eq('user_id', req.user.id).order('id', { ascending: false });
  res.json({ outfits: data || [] });
});

app.post('/api/outfits', auth, async (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'Outfit name required.' });

const { data: u } = await supabase.from('users').select('*').eq('id', req.user.id).single();
const { data: eq } = await supabase.from('user_inventory').select('asset_id').eq('user_id', req.user.id).eq('is_equipped', true);
const { data, error } = await supabase.from('user_outfits').insert([{
user_id: req.user.id,
name: name.trim(),
avatar_type: u.avatar_type || 'R6',
head_color: u.head_color,
torso_color: u.torso_color,
left_arm_color: u.left_arm_color,
right_arm_color: u.right_arm_color,
left_leg_color: u.left_leg_color,
right_leg_color: u.right_leg_color,
equipped_asset_ids: (eq || []).map(function(x) { return x.asset_id; })
}]).select().single();
if (error) return res.status(400).json({ error: error.message });
res.json({ outfit: data });
});
app.post('/api/outfits/:id/wear', auth, async (req, res) => {
const { data: o } = await supabase.from('user_outfits').select('*').eq('id', req.params.id).eq('user_id', req.user.id).single();
if (!o) return res.status(404).json({ error: 'Outfit not found.' });
await supabase.from('users').update({
avatar_type: o.avatar_type,
head_color: o.head_color,
torso_color: o.torso_color,
left_arm_color: o.left_arm_color,
right_arm_color: o.right_arm_color,
left_leg_color: o.left_leg_color,
right_leg_color: o.right_leg_color
}).eq('id', req.user.id);
await supabase.from('user_inventory').update({ is_equipped: false }).eq('user_id', req.user.id);
if (o.equipped_asset_ids && o.equipped_asset_ids.length) {
await supabase.from('user_inventory').update({ is_equipped: true }).eq('user_id', req.user.id).in('asset_id', o.equipped_asset_ids);
}
res.json({ success: true });
});
app.delete('/api/outfits/:id', auth, async (req, res) => {
await supabase.from('user_outfits').delete().eq('id', req.params.id).eq('user_id', req.user.id);
res.json({ success: true });
});
// --- GAMES & CATALOG ---
app.get('/api/games', async (req, res) => {
const { data } = await supabase.from('assets').select('*').eq('asset_type', 'Place').order('id', { ascending: true });
res.json({ games: data || [] });
});
app.get('/api/catalog', async (req, res) => {
const { data } = await supabase.from('assets').select('*, users:creator_id(username)').eq('is_for_sale', true).neq('asset_type', 'Place').order('id', { ascending: false });
res.json({ assets: data || [] });
});
app.post('/api/catalog/buy/:assetId', auth, async (req, res) => {
const assetId = parseInt(req.params.assetId, 10);
const { data: user } = await supabase.from('users').select('').eq('id', req.user.id).single();
const { data: asset } = await supabase.from('assets').select('').eq('id', assetId).single();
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
