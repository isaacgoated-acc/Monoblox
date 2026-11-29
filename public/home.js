var authMode = 'register';

(function initLandingUI() {
  var bg = document.getElementById('mosaic-bg');
  if (bg) {
    var html = '';
    for (var i = 0; i < 24; i++) {
      html += '<div class="mosaic-tile"></div>';
    }
    bg.innerHTML = html;
  }

  var bdaySelects = document.querySelectorAll('.bday-row select');
  if (bdaySelects.length >= 3) {
    var daysHtml = '<option value="">Day</option>';
    for (var d = 1; d <= 31; d++) {
      daysHtml += '<option value="' + d + '">' + d + '</option>';
    }
    bdaySelects[1].innerHTML = daysHtml;

    var yearsHtml = '<option value="">Year</option>';
    for (var y = 2020; y >= 1925; y--) {
      yearsHtml += '<option value="' + y + '">' + y + '</option>';
    }
    bdaySelects[2].innerHTML = yearsHtml;
  }

  var cachedUser = null;
  try {
    cachedUser = JSON.parse(localStorage.getItem('monoblox_cached_user') || 'null');
  } catch (e) {}

  if (cachedUser && cachedUser.username) {
    showDashboardUI(cachedUser);
  }
})();

function showDashboardUI(u) {
  var nav = document.getElementById('navbar');
  var outView = document.getElementById('logged-out-view');
  var inView = document.getElementById('logged-in-view');

  if (nav) nav.style.display = 'flex';
  if (outView) outView.style.display = 'none';
  if (inView) inView.style.display = 'flex';

  var ver = u.is_verified ? '<img src="/images/Verified.png" alt="Verified" class="icon-badge-lg" />' : '';
  var prem = u.is_premium ? '<img src="/images/Premium.png" alt="Premium" class="icon-badge-lg" />' : '';
  var titleEl = document.getElementById('welcome-title');
  if (titleEl) {
    titleEl.innerHTML = 'Home — ' + u.username + ver + prem;
  }
}

function selectGender(btn) {
  var all = document.querySelectorAll('.gender-btn');
  for (var i = 0; i < all.length; i++) all[i].classList.remove('selected');
  btn.classList.add('selected');
}

function toggleAuthMode() {
  authMode = (authMode === 'register') ? 'login' : 'register';
  var isReg = (authMode === 'register');
  document.getElementById('auth-heading').innerText = isReg ? 'SIGN UP AND START HAVING FUN!' : 'LOGIN TO MONOBLOX';
  document.getElementById('auth-submit-btn').innerText = isReg ? 'Sign Up' : 'Log In';
  document.getElementById('toggle-auth-mode').innerText = isReg ? 'Log In' : 'Sign Up';
  document.getElementById('signup-extra-top').style.display = isReg ? 'block' : 'none';
  document.getElementById('signup-extra-bottom').style.display = isReg ? 'block' : 'none';
  document.getElementById('msg').innerText = '';
}

function toggleChatDock() {
  var body = document.getElementById('chat-dock-body');
  var open = body.style.display === 'block';
  body.style.display = open ? 'none' : 'block';
  document.getElementById('chat-arrow').innerText = open ? '▲' : '▼';
}

async function submitAuth() {
  var msg = document.getElementById('msg');
  msg.innerText = 'Connecting...';
  try {
    var res = await fetch('/api/' + authMode, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        username: document.getElementById('username').value,
        password: document.getElementById('password').value
      })
    });
    var data = await res.json();
    if (!res.ok) {
      msg.innerText = data.error || 'Authentication failed.';
      return;
    }
    if (data.token) localStorage.setItem('monoblox_token', data.token);
    if (data.user) localStorage.setItem('monoblox_cached_user', JSON.stringify(data.user));
    location.reload();
  } catch (err) {
    msg.innerText = 'Network error: ' + err.message;
  }
}

async function claimDaily() {
  var res = await fetch('/api/daily-monos', { method: 'POST', credentials: 'include' });
  var data = await res.json();
  if (!res.ok) return alert(data.error);
  alert('Claimed ' + data.reward + ' Monos!');
  location.reload();
}

function playGame() {
  window.location.href = 'monoblox-player://1+launchmode:play+placelauncherurl:' + window.location.origin + '/game/PlaceLauncher.ashx';
}

async function loadHomeDashboard() {
  var data = null;
  var token = localStorage.getItem('monoblox_token');
  var headers = token ? { 'Authorization': 'Bearer ' + token } : {};

  try {
    var meRes = await fetch('/api/me', { credentials: 'include', headers: headers });
    if (meRes.ok) {
      data = await meRes.json();
      if (data.user) {
        localStorage.setItem('monoblox_cached_user', JSON.stringify(data.user));
      }
    }
  } catch (e) {}

  var u = data && data.user ? data.user : null;
  if (!u) {
    try { u = JSON.parse(localStorage.getItem('monoblox_cached_user') || 'null'); } catch (e) {}
  }

  if (!u || !u.username) {
    document.getElementById('navbar').style.display = 'none';
    document.getElementById('logged-out-view').style.display = 'flex';
    document.getElementById('logged-in-view').style.display = 'none';
    return;
  }

  showDashboardUI(u);

  try {
    var usersRes = await fetch('/api/users');
    var usersData = await usersRes.json();
    var users = usersData.users || [];
    document.getElementById('members-header').innerText = 'Friends (' + users.length + ')';
    document.getElementById('people-strip').innerHTML = users.map(function(p) {
      var pVer = p.is_verified ? '<img src="/images/Verified.png" class="icon-badge-sm" style="height:12px;" />' : '';
      return '<div class="friend-card-2022" onclick="window.location.href=\'/profile.html?id=' + p.id + '\'">' +
        '<div class="friend-avatar-2022">' + p.username.charAt(0).toUpperCase() + '</div>' +
        '<div class="friend-name-2022">' + p.username + pVer + '</div>' +
      '</div>';
    }).join('');

    document.getElementById('chat-friends-list').innerHTML = users.map(function(p) {
      return '<div style="padding:6px;border-bottom:1px solid #2b2d30;cursor:pointer;" onclick="window.location.href=\'/profile.html?id=' + p.id + '\'">● ' + p.username + '</div>';
    }).join('');
  } catch (e) {}

  try {
    var gamesRes = await fetch('/api/games');
    var gamesData = await gamesRes.json();
    var games = gamesData.games || [];
    document.getElementById('home-games').innerHTML = games.length ? games.map(function(g) {
      var thumb = g.thumbnail_url ? '<img src="' + g.thumbnail_url + '" alt="' + g.name + '" />' : g.name;
      return '<div class="g-tile-2022" onclick="playGame()">' +
        '<div class="g-thumb-2022">' + thumb + '</div>' +
        '<div class="g-name-2022">' + g.name + '</div>' +
        '<div class="g-stats-2022"><span>👍 92%</span><span>👤 Playing</span></div>' +
      '</div>';
    }).join('') : '<p style="color:#bdbebe;font-size:13px;">No experiences published yet.</p>';
  } catch (e) {}

  try {
    var catRes = await fetch('/api/catalog');
    var catData = await catRes.json();
    var assets = catData.assets || [];
    document.getElementById('home-catalog').innerHTML = assets.length ? assets.slice(0, 6).map(function(a) {
      var thumb = a.thumbnail_url ? '<img src="' + a.thumbnail_url + '" alt="' + a.name + '" style="object-fit:contain;background:#2b2d30;" />' : a.asset_type;
      return '<div class="g-tile-2022" onclick="window.location.href=\'/catalog.html\'">' +
        '<div class="g-thumb-2022" style="background:#2b2d30;">' + thumb + '</div>' +
        '<div class="g-name-2022">' + a.name + '</div>' +
        '<div class="g-stats-2022" style="color:#02b757;font-weight:800;">M$ ' + a.price_monos + '</div>' +
      '</div>';
    }).join('') : '<p style="color:#bdbebe;font-size:13px;">No Avatar Shop items yet.</p>';
  } catch (e) {}
}

loadHomeDashboard();
