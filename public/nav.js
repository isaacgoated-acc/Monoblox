async function initMonobloxPage(requireLogin) {
  const nav = document.getElementById('navbar');
  if (nav) {
    nav.innerHTML =
      '<div class="nav-left">' +
        '<a href="/index.html" class="brand">' +
          '<img src="/images/Monoblox.png" alt="Monoblox" />' +
        '</a>' +
        '<div class="top-links">' +
          '<a href="/games.html">Games</a>' +
          '<a href="/catalog.html">Catalog</a>' +
          '<a href="/avatar.html">Create</a>' +
          '<a href="/index.html">Monos</a>' +
        '</div>' +
        '<input class="top-search" placeholder="Search" onkeydown="if(event.key===\'Enter\') window.location.href=\'/members.html\'" />' +
      '</div>' +
      '<div id="user-bar" class="nav-right">Guest</div>';
  }

  const res = await fetch('/api/me');
  if (!res.ok) {
    if (requireLogin) window.location.href = '/index.html';
    return null;
  }

  const data = await res.json();
  const u = data.user;

  const userBar = document.getElementById('user-bar');
  if (userBar) {
    userBar.innerHTML =
      '<span><strong>' + u.username + '</strong></span>' +
      '<span class="monos-badge">M$ ' + Number(u.monos).toLocaleString() + '</span>' +
      '<button class="danger" style="padding:4px 9px; font-size:12px;" onclick="logoutUser()">Logout</button>';
  }

  // Guarantee sidebar exists on every logged-in page and never disappears
  let sidebar = document.getElementById('sidebar');
  if (!sidebar) {
    let layout = document.querySelector('.layout');
    if (!layout) {
      layout = document.createElement('div');
      layout.className = 'layout';
      const main = document.querySelector('.main-content');
      if (main) {
        main.parentNode.insertBefore(layout, main);
        layout.appendChild(main);
      } else {
        document.body.appendChild(layout);
      }
    }
    sidebar = document.createElement('div');
    sidebar.id = 'sidebar';
    sidebar.className = 'sidebar';
    layout.insertBefore(sidebar, layout.firstChild);
  }

  const isStaff = u.is_admin || (u.staff_role && u.staff_role !== 'user');
  const adminLink = isStaff ? '<a href="/admin.html" style="color:#8e44ad; font-weight:800;">⚙ Admin Panel</a>' : '';
  const path = window.location.pathname;

  function navItem(href, label) {
    const activeStyle = path.endsWith(href) ? ' style="background:#f2f4f5; color:#0074bd; font-weight:800;"' : '';
    return '<a href="' + href + '"' + activeStyle + '>' + label + '</a>';
  }

  sidebar.style.display = 'block';
  sidebar.innerHTML =
    '<div class="sidebar-user">' + u.username + '</div>' +
    navItem('/index.html', '🏠 Home') +
    navItem('/members.html', '👤 Followers (' + data.followers + ')') +
    navItem('/avatar.html', '👕 Avatar (' + (u.avatar_type || 'R6') + ')') +
    navItem('/catalog.html', '🛍 Catalog') +
    navItem('/games.html', '🎮 Games') +
    adminLink +
    '<a href="/catalog.html" class="sidebar-btn">Upgrade Now</a>';

  return data;
}

async function logoutUser() {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/index.html';
}
