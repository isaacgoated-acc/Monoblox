async function initMonobloxPage(requireLogin) {
  const nav = document.getElementById('navbar');
  nav.innerHTML =
    '<div style="display:flex; align-items:center; gap:24px;">' +
      '<a href="/index.html" class="brand">' +
        '<img src="/image/Monoblox.png" alt="Monoblox" onerror="this.style.display=\'none\'" />' +
        '<h1>MONOBLOX</h1>' +
      '</a>' +
      '<div class="nav-links">' +
        '<a href="/index.html">Home</a>' +
        '<a href="/games.html">Games</a>' +
        '<a href="/catalog.html">Catalog</a>' +
        '<a href="/avatar.html">Avatar</a>' +
        '<a href="/members.html">Members</a>' +
        '<a id="nav-admin" href="/admin.html" style="display:none; color:#ffd700;">Admin</a>' +
      '</div>' +
    '</div>' +
    '<div id="user-bar">Guest</div>';

  const res = await fetch('/api/me');
  if (!res.ok) {
    if (requireLogin) window.location.href = '/index.html';
    return null;
  }

  const data = await res.json();
  const u = data.user;
  if (u.is_admin) document.getElementById('nav-admin').style.display = 'inline';

  document.getElementById('user-bar').innerHTML =
    '<span><strong>' + u.username + '</strong></span> ' +
    '<span class="monos-badge">M$ ' + u.monos + ' Monos</span> ' +
    '<button class="danger" style="padding:5px 10px; font-size:12px;" onclick="logoutUser()">Logout</button>';

  return data;
}

async function logoutUser() {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/index.html';
}
