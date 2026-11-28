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

app.post('/api/register', async (req, res) => {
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
    res.json({ user: data });
  } catch (err) {
    res.status(500).json({ error: 'Server error: ' + err.message });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const { data: user, error } = await supabase.from('users').select('*').eq('username', username.trim()).single();
  if (error || !user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' });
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

app.get('/api/users', async (req, res) => {
  const { data } = await supabase.from('users').select('id, username, is_verified, is_premium, premium_tier, bio, created_at').order('id', { ascending: true }).limit(50);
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

app.get('/api/games', async (req, res) => {
  const { data } = await supabase.from('assets').select('*').eq('asset_type', 'Place').order('id', { ascending: true });
  res.json({ games: data || [] });
});

app.get('/api/catalog', async (req, res) => {
  const { data } = await supabase
    .from('assets')
    .select('*, users:creator_id(username)')
    .eq('is_for_sale', true)
    .neq('asset_type', 'Place')
    .order('id', { ascending: false });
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
app.post('/api/admin/asset', auth, async (req, res) => {
const { data: me } = await supabase.from('users').select('is_admin').eq('id', req.user.id).single();
if (!me || !me.is_admin) return res.status(403).json({ error: 'Admin only.' });
const { name, description, asset_type, price_monos, is_premium_only, is_limited, is_new, file_url, thumbnail_url } = req.body;
const { data, error } = await supabase.from('assets').insert([{
creator_id: req.user.id,
name,
description: description || '',
asset_type: asset_type || 'Hat',
price_monos: parseInt(price_monos || '0', 10),
is_for_sale: asset_type !== 'Place',
is_premium_only: Boolean(is_premium_only),
is_limited: Boolean(is_limited),
is_new: is_new !== undefined ? Boolean(is_new) : true,
file_url: file_url || null,
thumbnail_url: thumbnail_url || null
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
