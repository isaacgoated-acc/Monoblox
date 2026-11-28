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
  } catch {
    res.status(401).json({ error: 'Invalid session' });
  }
}

app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password || username.length < 3 || username.length > 20) {
    return res.status(400).json({ error: 'Username must be 3-20 characters.' });
  }
  const password_hash = await bcrypt.hash(password, 10);
  const { data, error } = await supabase
    .from('users')
    .insert([{ username, password_hash, monos: 100 }])
    .select('id, username, monos, is_verified, is_premium, premium_tier, avatar_type')
    .single();

  if (error) return res.status(400).json({ error: 'Username already taken.' });
  const token = jwt.sign({ id: data.id, username: data.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.cookie('monoblox_session', token, { httpOnly: true });
  res.json({ user: data });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const { data: user } = await supabase.from('users').select('*').eq('username', username).single();
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  const token = jwt.sign({ id: user.id, username: user.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.cookie('monoblox_session', token, { httpOnly: true });
  delete user.password_hash;
  res.json({ user });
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

app.post('/api/follow/:targetId', auth, async (req, res) => {
  const targetId = parseInt(req.params.targetId, 10);
  const { error } = await supabase.from('follows').insert([{ follower_id: req.user.id, following_id: targetId }]);
  if (error) return res.status(400).json({ error: 'Already following or invalid user.' });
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

app.get('/api/catalog', async (req, res) => {
  const { data } = await supabase.from('assets').select('*').eq('is_for_sale', true).order('id', { ascending: false });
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

  const newBalance = user.monos - asset.price_monos;
  await supabase.from('users').update({ monos: newBalance }).eq('id', user.id);
  await supabase.from('monos_transactions').insert([{ sender_id: user.id, receiver_id: asset.creator_id || null, amount: asset.price_monos, reason: `Bought ${asset.name}` }]);
  res.json({ success: true, monos: newBalance });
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
  res.send(`<?xml version="1.0" encoding="utf-8"?><roblox version="4"><Item class="BodyColors"><Properties><int name="HeadColor">${c.head_color}</int><int name="LeftArmColor">${c.left_arm_color}</int><int name="LeftLegColor">${c.left_leg_color}</int><int name="RightArmColor">${c.right_arm_color}</int><int name="RightLegColor">${c.right_leg_color}</int><int name="TorsoColor">${c.torso_color}</int></Properties></Item></roblox>`);
});

app.get('/v1/avatar-fetch/', async (req, res) => {
  const userId = req.query.userId || 1;
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const { data: u } = await supabase.from('users').select('*').eq('id', userId).single();
  const { data: equipped } = await supabase.from('user_inventory').select('asset_id').eq('user_id', userId).eq('is_equipped', true);

  res.json({
    resolvedAvatarType: u?.avatar_type || 'R6',
    accessoryVersionIds: (equipped || []).map(i => i.asset_id),
    equippedGearVersionIds: [],
    backpackGearVersionIds: [],
    bodyColorsUrl: `${baseUrl}/Asset/BodyColors.ashx?userId=${userId}`,
    scales: {
      height: Number(u?.height_scale || 1.0),
      width: Number(u?.width_scale || 1.0),
      head: Number(u?.head_scale || 1.0),
      depth: Number(u?.width_scale || 1.0),
      proportion: Number(u?.proportion_scale || 0.0),
      bodyType: Number(u?.body_type_scale || 0.0)
    }
  });
});

app.get('/game/PlaceLauncher.ashx', auth, (req, res) => {
  res.json({
    jobId: 'monoblox-2018-main',
    status: 2,
    joinScriptUrl: `${req.protocol}://${req.get('host')}/game/Join.ashx?userId=${req.user.id}`,
    authenticationUrl: `${req.protocol}://${req.get('host')}/Login/Negotiate.ashx`,
    authenticationTicket: 'monoblox-ticket'
  });
});

app.get('/game/Join.ashx', async (req, res) => {
  const { data: user } = await supabase.from('users').select('*').eq('id', req.query.userId || 1).single();
  const membershipMap = { BC: 'BuildersClub', TBC: 'TurboBuildersClub', OBC: 'OutrageousBuildersClub', Premium: 'OutrageousBuildersClub' };
  const membership = user?.is_premium ? (membershipMap[user.premium_tier] || 'BuildersClub') : 'None';

  const joinData = {
    ClientPort: 0,
    MachineAddress: process.env.GAME_SERVER_IP,
    ServerPort: parseInt(process.env.GAME_SERVER_PORT || '53640', 10),
    PingUrl: '',
    PingInterval: 30,
    UserName: user ? user.username : 'Player',
    SeleniumTestMode: false,
    UserId: user ? user.id : 1,
    SuperSafeChat: false,
    CharacterAppearance: `${req.protocol}://${req.get('host')}/v1/avatar-fetch/?userId=${user ? user.id : 1}`,
    ClientTicket: '',
    GameId: 'monoblox-place-1',
    PlaceId: 1,
    MeasurementUrl: '',
    WaitingForCharacterGuid: '26eb3e21-aa80-475b-a777-b43c3ea5f7d2',
    BaseUrl: `${req.protocol}://${req.get('host')}/`,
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
res.send(\r\n${JSON.stringify(joinData)});
});
app.listen(process.env.PORT || 3000, () => console.log(Monoblox live on port ${process.env.PORT || 3000}));---

#### File 4: `public/style.css`
*(Tip: When you type `public/style.css` into GitHub's file name box, GitHub automatically creates the `public` folder for you!)*
* **File name:** `public/style.css`
* **Contents:**
```css
* { box-sizing: border-box; font-family: 'Source Sans Pro', Arial, sans-serif; margin: 0; padding: 0; }
body { background: #e3e3e3; color: #191919; }
.navbar { background: #0074bd; color: #fff; padding: 12px 24px; display: flex; justify-content: space-between; align-items: center; }
.navbar h1 { font-size: 22px; letter-spacing: 1px; }
.monos-badge { background: #00558c; padding: 6px 12px; border-radius: 4px; font-weight: bold; }
.container { max-width: 960px; margin: 24px auto; padding: 0 16px; }
.card { background: #fff; padding: 20px; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.12); margin-bottom: 20px; }
input { padding: 8px 12px; border: 1px solid #ccc; border-radius: 3px; margin-right: 8px; }
button { background: #02b757; color: #fff; border: none; padding: 9px 16px; border-radius: 3px; font-weight: bold; cursor: pointer; }
button:hover { background: #029e4b; }
button.secondary { background: #0074bd; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; margin-top: 16px; }
.item { border: 1px solid #ddd; padding: 12px; border-radius: 4px; text-align: center; }
.item h4 { margin-bottom: 6px; }
.price { color: #02b757; font-weight: bold; margin-bottom: 10px; }
