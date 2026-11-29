require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/images', express.static(path.join(__dirname, 'images')));

const ROLE_LEVEL = { user: 0, moderator: 1, admin: 2, owner: 3 };

function getRoleLevel(u) {
  if (!u) return 0;
  if (u.id === 1) return 3;
  if (u.staff_role && ROLE_LEVEL[u.staff_role] !== undefined && u.staff_role !== 'user') {
    return ROLE_LEVEL[u.staff_role];
  }
  return u.is_admin ? 3 : 0;
}

function getEffectiveRoleName(u) {
  if (!u) return 'user';
  if (u.id === 1) return 'owner';
  if (u.staff_role && u.staff_role !== 'user') return u.staff_role;
  return u.is_admin ? 'owner' : 'user';
}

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
  } catch (e) {}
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

function requireStaff(minRole) {
  return async function(req, res, next) {
    const { data: u } = await supabase.from('users').select('*').eq('id', req.user.id).single();
    const level = getRoleLevel(u);
    const required = ROLE_LEVEL[minRole] || 1;
    if (!u || level < required) {
      await logAudit(req.user.id, req.user.username, getEffectiveRoleName(u), 'UNAUTHORIZED_STAFF_ATTEMPT', req.path, 'Required: ' + minRole, true);
      return res.status(403).json({ error: 'Permission denied. Requires ' + minRole + ' role.' });
    }
    req.staffUser = u;
    next();
  };
}

// Fixed cookie settings so login works reliably across HTTP, HTTPS & Render proxies
function setSessionCookie(res, token) {
  res.cookie('monoblox_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

app.get('/api/health', async (req, res) => {
  const { error } = await supabase.from('users').select('id').limit(1);
  if (error) return res.status(500).json({ ok: false, supabaseError: error.message });
  res.json({ ok: true, message: 'Monoblox & Supabase connected!' });
});

// --- DIRECT FILE UPLOAD TO SUPABASE STORAGE (.rbxl, .rbxm, .png, .jpg) ---
app.post('/api/upload', auth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file selected.' });

    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = req.user.id + '/' + Date.now() + '_' + safeName;

    // Auto-ensure bucket exists
    await supabase.storage.createBucket('monoblox-assets', { public: true }).catch(function() {});

    const { error: upErr } = await supabase.storage
      .from('monoblox-assets')
      .upload(storagePath, req.file.buffer, {
        contentType: req.file.mimetype || 'application/octet-stream',
        upsert: true
      });

    if (upErr) return res.status(400).json({ error: 'Storage upload error: ' + upErr.message });

    const { data: pubData } = supabase.storage.from('monoblox-assets').getPublicUrl(storagePath);
    res.json({ url: pubData.publicUrl });
  } catch (err) {
    res.status(500).json({ error: 'Upload failed: ' + err.message });
  }
});

// --- AUTH ---
app.post('/api/register', rateLimit(10, 60000), async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password || username.trim().length < 3 || username.trim().length > 20) {
      return res.status(400).json({ error: 'Username must be 3-20 characters.' });
    }
    const password_hash = await bcrypt.hash(password, 10);
    const { data, error } = await supabase
      .from('users')
      .insert([{ username: username.trim(), password_hash, monos: 100 }])
      .select('id, username, monos, is_verified, is_premium, premium_tier, avatar_type, is_admin')
      .single();

    if (error) {
      if (error.code === '23505') return res.status(400).json({ error: 'Username already taken.' });
      return res.status(400).json({ error: 'Supabase error: ' + error.message });
    }

    const token = jwt.sign({ id: data.id, username: data.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
    setSessionCookie(res, token);
    data.effective_role = getEffectiveRoleName(data);
    res.json({ user: data });
  } catch (err) {
    res.status(500).json({ error: 'Server error: ' + err.message });
  }
});

app.post('/api/login', rateLimit(20, 60000), async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Enter username and password.' });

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
    user.effective_role = getEffectiveRoleName(user);
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: 'Login error: ' + err.message });
  }
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('monoblox_session', { path: '/' });
  res.json({ success: true });
});

app.get('/api/me', auth, async (req, res) => {
  const { data: user } = await supabase.from('users').select('*').eq('id', req.user.id).single();
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.is_banned) {
    res.clearCookie('monoblox_session', { path: '/' });
    return res.status(403).json({ error: 'Account banned.' });
  }
  delete user.password_hash;
  user.effective_role = getEffectiveRoleName(user);

  const { count: followers } = await supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', user.id);
  const { count: following } = await supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', user.id);
  const { data: inventory } = await supabase.from('user_inventory').select('*, assets(*)').eq('user_id', user.id);

  res.json({ user, followers: followers || 0, following: following || 0, inventory: inventory || [] });
});

// --- PUBLIC USER PROFILE BY ID ---
app.get('/api/users/:id', async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (isNaN(targetId)) return res.status(400).json({ error: 'Invalid user ID.' });

  const { data: user, error } = await supabase
    .from('users')
    .select('id, username, bio, is_verified, is_premium, premium_tier, is_admin, avatar_type, head_color, torso_color, left_arm_color, right_arm_color, left_leg_color, right_leg_color, created_at')
    .eq('id', targetId)
    .single();

  if (error || !user) return res.status(404).json({ error: 'Player #' + targetId + ' not found.' });

  const { count: followers } = await supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', targetId);
  const { count: following } = await supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', targetId);
  const { data: inventory } = await supabase.from('user_inventory').select('*, assets(*)').eq('user_id', targetId);
  const { data: creations } = await supabase.from('assets').select('*').eq('creator_id', targetId).order('id', { ascending: false });

  let isFollowing = false;
  const token = req.cookies.monoblox_session;
  if (token) {
    try {
      const viewer = jwt.verify(token, process.env.JWT_SECRET);
      const { data: fRow } = await supabase.from('follows').select('follower_id').eq('follower_id', viewer.id).eq('following_id', targetId).single();
      isFollowing = Boolean(fRow);
    } catch (e) {}
  }

  res.json({
    user: user,
    followers: followers || 0,
    following: following || 0,
    inventory: inventory || [],
    creations: creations || [],
    isFollowing: isFollowing
  });
});

app.post('/api/profile/bio', auth, async (req, res) => {
  const bio = String(req.body.bio || '').slice(0, 300);
  const { error } = await supabase.from('users').update({ bio: bio }).eq('id', req.user.id);
if (error) return res.status(400).json({ error: error.message });
res.json({ success: true, bio: bio });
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
// --- DEVELOP / CREATE ---
app.get('/api/develop/mine', auth, async (req, res) => {
const { data, error } = await supabase.from('assets').select('*').eq('creator_id', req.user.id).order('id', { ascending: false });
if (error) return res.status(500).json({ error: error.message });
res.json({ creations: data || [] });
});
app.post('/api/develop/create', auth, rateLimit(20, 60000), async (req, res) => {
const { name, description, asset_type, price_monos, file_url, thumbnail_url, is_for_sale } = req.body;
if (!name || name.trim().length < 2) {
return res.status(400).json({ error: 'Creation name is required.' });
}
const allowedTypes = ['Place', 'Shirt', 'Pants', 'Decal', 'Audio', 'Model', 'Hat', 'Gear'];
const cleanType = allowedTypes.includes(asset_type) ? asset_type : 'Place';
const cleanPrice = Math.max(0, parseInt(price_monos || '0', 10));
const { data, error } = await supabase.from('assets').insert([{
creator_id: req.user.id,
name: name.trim(),
description: (description || '').trim(),
asset_type: cleanType,
price_monos: cleanPrice,
is_for_sale: cleanType === 'Place' ? false : (is_for_sale !== false),
file_url: (file_url || '').trim() || null,
thumbnail_url: (thumbnail_url || '').trim() || null
}]).select().single();
if (error) return res.status(400).json({ error: error.message });
if (cleanType !== 'Place') {
await supabase.from('user_inventory').upsert([{ user_id: req.user.id, asset_id: data.id }], { onConflict: 'user_id,asset_id' });
}
res.json({ asset: data });
});
// --- MEMBERS & FOLLOW ---
app.get('/api/users', async (req, res) => {
const { data } = await supabase.from('users').select('id, username, is_verified, is_premium, premium_tier, is_admin, bio, created_at').order('id', { ascending: true }).limit(100);
res.json({ users: data || [] });
});
app.post('/api/follow/:targetId', auth, async (req, res) => {
const targetId = parseInt(req.params.targetId, 10);
if (targetId === req.user.id) return res.status(400).json({ error: 'You cannot follow yourself.' });
const { error } = await supabase.from('follows').insert([{ follower_id: req.user.id, following_id: targetId }]);
if (error) return res.status(400).json({ error: 'Already following or invalid player.' });
res.json({ success: true });
});
app.delete('/api/follow/:targetId', auth, async (req, res) => {
const targetId = parseInt(req.params.targetId, 10);
await supabase.from('follows').delete().eq('follower_id', req.user.id).eq('following_id', targetId);
res.json({ success: true });
});
// --- GROUPS SYSTEM ---
app.get('/api/groups', async (req, res) => {
const { data: groups, error } = await supabase.from('groups').select('*').order('id', { ascending: true });
if (error) return res.status(500).json({ error: error.message });
const { data: allUsers } = await supabase.from('users').select('id, username, is_verified, is_premium');
const userMap = {};
(allUsers || []).forEach(function(u) { userMap[u.id] = u; });
const { data: memberships } = await supabase.from('group_members').select('*');
let myUserId = null;
const token = req.cookies.monoblox_session;
if (token) {
try { myUserId = jwt.verify(token, process.env.JWT_SECRET).id; } catch (e) {}
}
const enriched = (groups || []).map(function(g) {
const members = (memberships || []).filter(function(m) { return m.group_id === g.id; });
const myMem = myUserId ? members.find(function(m) { return m.user_id === myUserId; }) : null;
return {
id: g.id,
owner_id: g.owner_id,
owner_username: userMap[g.owner_id] ? userMap[g.owner_id].username : ('User #' + g.owner_id),
name: g.name,
description: g.description,
emblem_url: g.emblem_url,
shout_text: g.shout_text,
shout_author: g.shout_author,
shout_updated_at: g.shout_updated_at,
member_count: members.length,
is_member: Boolean(myMem),
my_rank: myMem ? myMem.rank_name : 'Guest',
my_rank_level: myMem ? myMem.rank_level : 0
};
});
res.json({ groups: enriched });
});
app.get('/api/groups/:id', async (req, res) => {
const groupId = parseInt(req.params.id, 10);
const { data: group, error } = await supabase.from('groups').select('*').eq('id', groupId).single();
if (error || !group) return res.status(404).json({ error: 'Group not found.' });
const { data: allUsers } = await supabase.from('users').select('id, username, is_verified, is_premium');
const userMap = {};
(allUsers || []).forEach(function(u) { userMap[u.id] = u; });
const { data: rawMembers } = await supabase.from('group_members').select('*').eq('group_id', groupId).order('rank_level', { ascending: false });
const members = (rawMembers || []).map(function(m) {
const u = userMap[m.user_id] || { id: m.user_id, username: 'User #' + m.user_id };
return {
user_id: m.user_id,
username: u.username,
is_verified: Boolean(u.is_verified),
is_premium: Boolean(u.is_premium),
rank_name: m.rank_name,
rank_level: m.rank_level
};
});
const { data: wall } = await supabase.from('group_wall').select('*').eq('group_id', groupId).order('id', { ascending: false }).limit(30);
res.json({
group: group,
owner_username: userMap[group.owner_id] ? userMap[group.owner_id].username : ('User #' + group.owner_id),
members: members,
wall: wall || []
});
});
app.post('/api/groups', auth, rateLimit(5, 60000), async (req, res) => {
const { name, description, emblem_url } = req.body;
if (!name || name.trim().length < 3 || name.trim().length > 45) {
return res.status(400).json({ error: 'Group name must be 3-45 characters.' });
}
const { data: user } = await supabase.from('users').select('*').eq('id', req.user.id).single();
if (!user || Number(user.monos) < 100) {
return res.status(400).json({ error: 'You need 100 Monos to create a Group!' });
}
const { data: group, error } = await supabase.from('groups').insert([{
owner_id: user.id,
name: name.trim(),
description: (description || '').trim(),
emblem_url: (emblem_url || '').trim(),
shout_text: 'Welcome to ' + name.trim() + '!',
shout_author: user.username
}]).select().single();
if (error) {
if (error.code === '23505') return res.status(400).json({ error: 'A group with that name already exists.' });
return res.status(400).json({ error: error.message });
}
const newBalance = Number(user.monos) - 100;
await supabase.from('users').update({ monos: newBalance }).eq('id', user.id);
await supabase.from('monos_transactions').insert([{ sender_id: user.id, amount: 100, reason: 'Created Group: ' + group.name }]);
await supabase.from('group_members').insert([{
group_id: group.id,
user_id: user.id,
rank_name: 'Owner',
rank_level: 255
}]);
res.json({ group: group, monos: newBalance });
});
app.post('/api/groups/:id/join', auth, async (req, res) => {
const groupId = parseInt(req.params.id, 10);
const { error } = await supabase.from('group_members').insert([{
group_id: groupId,
user_id: req.user.id,
rank_name: 'Member',
rank_level: 1
}]);
if (error) return res.status(400).json({ error: 'Already in this group.' });
res.json({ success: true });
});
app.post('/api/groups/:id/leave', auth, async (req, res) => {
const groupId = parseInt(req.params.id, 10);
const { data: group } = await supabase.from('groups').select('owner_id').eq('id', groupId).single();
if (group && group.owner_id === req.user.id) {
return res.status(400).json({ error: 'Group owners cannot leave their own group.' });
}
await supabase.from('group_members').delete().eq('group_id', groupId).eq('user_id', req.user.id);
res.json({ success: true });
});
app.post('/api/groups/:id/shout', auth, async (req, res) => {
const groupId = parseInt(req.params.id, 10);
const shout = String(req.body.shout_text || '').slice(0, 255);
const { data: mem } = await supabase.from('group_members').select('rank_level').eq('group_id', groupId).eq('user_id', req.user.id).single();
if (!mem || mem.rank_level < 100) {
return res.status(403).json({ error: 'Only Group Owners or Officers can post shouts.' });
}
await supabase.from('groups').update({
shout_text: shout,
shout_author: req.user.username,
shout_updated_at: new Date().toISOString()
}).eq('id', groupId);
res.json({ success: true });
});
app.post('/api/groups/:id/wall', auth, rateLimit(10, 60000), async (req, res) => {
const groupId = parseInt(req.params.id, 10);
const message = String(req.body.message || '').trim().slice(0, 400);
if (!message) return res.status(400).json({ error: 'Wall post cannot be empty.' });
const { data: mem } = await supabase.from('group_members').select('user_id').eq('group_id', groupId).eq('user_id', req.user.id).single();
if (!mem) return res.status(403).json({ error: 'Join the group first to post on the wall!' });
await supabase.from('group_wall').insert([{
group_id: groupId,
user_id: req.user.id,
username: req.user.username,
message: message
}]);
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
const { data, error } = await supabase.from('assets').select('*').eq('asset_type', 'Place').order('id', { ascending: true });
if (error) return res.status(500).json({ error: error.message });
res.json({ games: data || [] });
});
app.get('/api/catalog', async (req, res) => {
const { data, error } = await supabase.from('assets').select('*').neq('asset_type', 'Place').order('id', { ascending: false });
if (error) return res.status(500).json({ error: error.message });
const visible = (data || []).filter(function(item) { return item.is_for_sale !== false; });
res.json({ assets: visible });
});
app.post('/api/catalog/buy/:assetId', auth, async (req, res) => {
const assetId = parseInt(req.params.assetId, 10);
const { data: user } = await supabase.from('users').select('').eq('id', req.user.id).single();
const { data: asset } = await supabase.from('assets').select('').eq('id', assetId).single();
if (!asset || asset.is_for_sale === false) return res.status(404).json({ error: 'Item not for sale.' });
if (asset.is_premium_only && !user.is_premium) return res.status(403).json({ error: 'Monoblox Premium required!' });
if (user.monos < asset.price_monos) return res.status(400).json({ error: 'Not enough Monos!' });
const { error: invErr } = await supabase.from('user_inventory').insert([{ user_id: user.id, asset_id: asset.id }]);
if (invErr) return res.status(400).json({ error: 'You already own this item.' });
const newBalance = Number(user.monos) - Number(asset.price_monos);
await supabase.from('users').update({ monos: newBalance }).eq('id', user.id);
await supabase.from('monos_transactions').insert([{ sender_id: user.id, receiver_id: asset.creator_id || null, amount: asset.price_monos, reason: 'Bought ' + asset.name }]);
res.json({ success: true, monos: newBalance });
});
// =========================================================================
// STAFF & ADMIN API
// =========================================================================
app.get('/api/admin/overview', auth, requireStaff('moderator'), async (req, res) => {
const { data: servers } = await supabase.from('game_servers').select('').order('id', { ascending: true });
const { data: logs } = await supabase.from('audit_logs').select('').order('id', { ascending: false }).limit(60);
res.json({
staffRole: getEffectiveRoleName(req.staffUser),
servers: servers || [],
auditLogs: logs || []
});
});
app.post('/api/admin/moderate', auth, rateLimit(20, 60000), requireStaff('moderator'), async (req, res) => {
const { target_username, action_type, reason } = req.body;
if (!target_username || !action_type || !reason) {
return res.status(400).json({ error: 'Target username, action, and reason are required.' });
}
const { data: target } = await supabase.from('users').select('*').eq('username', target_username.trim()).single();
if (!target) return res.status(404).json({ error: 'Player not found.' });
if (getRoleLevel(target) >= getRoleLevel(req.staffUser) && target.id !== req.staffUser.id) {
return res.status(403).json({ error: 'Cannot moderate staff of equal or higher rank.' });
}
if ((action_type === 'ban' || action_type === 'unban') && getRoleLevel(req.staffUser) < ROLE_LEVEL.admin) {
return res.status(403).json({ error: 'Only Admins or Owners can ban or unban accounts.' });
}
await supabase.from('moderation_records').insert([{
target_user_id: target.id,
staff_user_id: req.staffUser.id,
action_type: action_type,
reason: reason
}]);
if (action_type === 'ban') {
await supabase.from('users').update({ is_banned: true, ban_reason: reason }).eq('id', target.id);
await supabase.from('server_commands').insert([{
issued_by: req.staffUser.username,
command: 'kick',
target_username: target.username,
arg_value: 'Banned: ' + reason
}]);
} else if (action_type === 'unban') {
await supabase.from('users').update({ is_banned: false, ban_reason: '' }).eq('id', target.id);
} else if (action_type === 'kick' || action_type === 'warn' || action_type === 'mute') {
await supabase.from('server_commands').insert([{
issued_by: req.staffUser.username,
command: action_type,
target_username: target.username,
arg_value: reason
}]);
}
await logAudit(req.staffUser.id, req.staffUser.username, getEffectiveRoleName(req.staffUser), 'MOD_' + action_type.toUpperCase(), target.username, reason, action_type === 'ban');
res.json({ success: true });
});
app.post('/api/admin/command', auth, rateLimit(30, 60000), requireStaff('moderator'), async (req, res) => {
const { command, target_username, arg_value } = req.body;
const modAllowed = ['freeze', 'unfreeze', 'warn', 'kick'];
if (!modAllowed.includes(command) && getRoleLevel(req.staffUser) < ROLE_LEVEL.admin) {
return res.status(403).json({ error: 'Command "' + command + '" requires Admin or Owner rank.' });
}
await supabase.from('server_commands').insert([{
issued_by: req.staffUser.username,
command: command,
target_username: (target_username || '').trim(),
arg_value: String(arg_value || '')
}]);
await logAudit(req.staffUser.id, req.staffUser.username, getEffectiveRoleName(req.staffUser), 'CMD_' + command.toUpperCase(), target_username || 'ALL', String(arg_value || ''), false);
res.json({ success: true });
});
app.post('/api/admin/asset', auth, rateLimit(15, 60000), requireStaff('admin'), async (req, res) => {
const { name, description, asset_type, price_monos, is_premium_only, is_limited, is_new, file_url, thumbnail_url } = req.body;
const payload = {
creator_id: req.staffUser.id,
name: name,
description: description || '',
asset_type: asset_type || 'Hat',
price_monos: parseInt(price_monos || '0', 10),
is_for_sale: asset_type !== 'Place',
is_premium_only: Boolean(is_premium_only),
file_url: file_url || null,
thumbnail_url: thumbnail_url || null
};
if (is_limited !== undefined) payload.is_limited = Boolean(is_limited);
if (is_new !== undefined) payload.is_new = Boolean(is_new);
const { data, error } = await supabase.from('assets').insert([payload]).select().single();
if (error) return res.status(400).json({ error: error.message });
await logAudit(req.staffUser.id, req.staffUser.username, getEffectiveRoleName(req.staffUser), 'PUBLISH_ASSET', name, asset_type + ' (M$ ' + (price_monos || 0) + ')', false);
res.json({ asset: data });
});
app.post('/api/admin/user', auth, rateLimit(15, 60000), requireStaff('admin'), async (req, res) => {
const { target_id, add_monos, is_verified, is_premium, premium_tier, staff_role, grant_asset_id, revoke_asset_id } = req.body;
const { data: target } = await supabase.from('users').select('*').eq('id', target_id).single();
if (!target) return res.status(404).json({ error: 'Target user not found.' });
const updates = {
monos: Math.max(0, Number(target.monos) + parseInt(add_monos || '0', 10)),
is_verified: Boolean(is_verified),
is_premium: Boolean(is_premium),
premium_tier: premium_tier || 'None'
};
if (staff_role && staff_role !== target.staff_role) {
if (getRoleLevel(req.staffUser) < ROLE_LEVEL.owner) {
return res.status(403).json({ error: 'Only the Owner can promote or demote staff roles.' });
}
updates.staff_role = staff_role;
updates.is_admin = (staff_role === 'admin' || staff_role === 'owner');
}
await supabase.from('users').update(updates).eq('id', target_id);
if (grant_asset_id) {
await supabase.from('user_inventory').upsert([{ user_id: target.id, asset_id: parseInt(grant_asset_id, 10) }], { onConflict: 'user_id,asset_id' });
}
if (revoke_asset_id) {
await supabase.from('user_inventory').delete().eq('user_id', target.id).eq('asset_id', parseInt(revoke_asset_id, 10));
}
await logAudit(req.staffUser.id, req.staffUser.username, getEffectiveRoleName(req.staffUser), 'UPDATE_PLAYER_DATA', target.username, 'Monos delta: ' + (add_monos || 0), true);
res.json({ success: true });
});
// =========================================================================
// 2018 RCCSERVICE BRIDGE ENDPOINTS
// =========================================================================
app.post('/api/server/heartbeat', async (req, res) => {
const secret = req.headers['x-server-secret'];
if (secret !== process.env.JWT_SECRET) return res.status(403).json({ error: 'Forbidden' });
const { job_id, place_id, server_ip, server_port, build_version, uptime_seconds, players } = req.body;
const activeList = Array.isArray(players) ? players : [];
await supabase.from('game_servers').upsert([{
job_id: job_id || 'monoblox-2018-main',
place_id: place_id || 1,
server_ip: server_ip || process.env.GAME_SERVER_IP || '127.0.0.1',
server_port: server_port || parseInt(process.env.GAME_SERVER_PORT || '53640', 10),
player_count: activeList.length,
build_version: build_version || '2018-v347',
uptime_seconds: uptime_seconds || 0,
active_players: activeList,
updated_at: new Date().toISOString()
}], { onConflict: 'job_id' });
const { data: cmds } = await supabase
.from('server_commands')
.select('*')
.eq('job_id', job_id || 'monoblox-2018-main')
.eq('executed', false)
.order('id', { ascending: true });
if (cmds && cmds.length) {
const ids = cmds.map(function(c) { return c.id; });
await supabase.from('server_commands').update({ executed: true }).in('id', ids);
}
res.json({ commands: cmds || [] });
});
app.post('/api/server/staff-action', async (req, res) => {
const secret = req.headers['x-server-secret'];
if (secret !== process.env.JWT_SECRET) return res.status(403).json({ error: 'Forbidden' });
const { actor_username, command, target_username, reason } = req.body;
const { data: actor } = await supabase.from('users').select('*').eq('username', actor_username).single();
if (!actor || getRoleLevel(actor) < ROLE_LEVEL.moderator) {
return res.status(403).json({ allowed: false, error: 'Not authorized' });
}
if (command === 'ban' && getRoleLevel(actor) >= ROLE_LEVEL.admin && target_username) {
const { data: target } = await supabase.from('users').select('id').eq('username', target_username).single();
if (target) {
await supabase.from('users').update({ is_banned: true, ban_reason: reason || 'Banned in-game' }).eq('id', target.id);
await supabase.from('moderation_records').insert([{ target_user_id: target.id, staff_user_id: actor.id, action_type: 'ban', reason: reason || 'Banned in-game' }]);
}
}
await logAudit(actor.id, actor.username, getEffectiveRoleName(actor), 'INGAME_' + command.toUpperCase(), target_username || 'SERVER', reason || '', command === 'ban');
res.json({ allowed: true });
});
// --- 2018 CLIENT & RCCSERVICE ASSET/JOIN ENDPOINTS ---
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
app.get('/game/PlaceLauncher.ashx', auth, async (req, res) => {
const { data: u } = await supabase.from('users').select('is_banned, ban_reason').eq('id', req.user.id).single();
if (u && u.is_banned) {
return res.status(403).json({ status: 4, error: 'Banned: ' + (u.ban_reason || 'Account banned') });
}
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
if (user && user.is_banned) {
return res.status(403).send('Banned: ' + (user.ban_reason || 'Account suspended'));
}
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
