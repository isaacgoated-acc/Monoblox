(function() {
  var origFetch = window.fetch;
  window.fetch = function(url, options) {
    options = options || {};
    options.credentials = 'same-origin';
    var token = localStorage.getItem('monoblox_token');
    if (token && typeof url === 'string' && url.indexOf('/api/') === 0) {
      options.headers = options.headers || {};
      if (options.headers instanceof Headers) {
        options.headers.set('Authorization', 'Bearer ' + token);
      } else {
        options.headers['Authorization'] = 'Bearer ' + token;
      }
    }
    return origFetch.call(this, url, options);
  };

  var ICONS = {
    menu: '<svg class="nav-svg" viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>',
    home: '<svg class="nav-svg" viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z"/></svg>',
    profile: '<svg class="nav-svg" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>',
    friends: '<svg class="nav-svg" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.8 0 5 1.8 5 5"/></svg>',
    avatar: '<svg class="nav-svg" viewBox="0 0 24 24"><circle cx="12" cy="6" r="2.5"/><path d="M8 10h8l1 5h-2v5H9v-5H7l1-5z"/><ellipse cx="12" cy="20.5" rx="7" ry="1.8"/></svg>',
    inventory: '<svg class="nav-svg" viewBox="0 0 24 24"><path d="M6 7h12l1 13H5L6 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/><rect x="9" y="11" width="6" height="4" rx="1"/></svg>',
    trade: '<svg class="nav-svg" viewBox="0 0 24 24"><polyline points="17 2 21 6 17 10"/><line x1="3" y1="6" x2="21" y2="6"/><polyline points="7 22 3 18 7 14"/><line x1="21" y1="18" x2="3" y2="18"/></svg>',
    groups: '<svg class="nav-svg" viewBox="0 0 24 24"><circle cx="12" cy="7" r="3"/><path d="M6 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="5" cy="10" r="2"/><circle cx="19" cy="10" r="2"/></svg>',
    blog: '<svg class="nav-svg" viewBox="0 0 24 24"><path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 8.5a5 5 0 0 1 0 7"/></svg>',
    store: '<svg class="nav-svg" viewBox="0 0 24 24"><path d="M6 7h12l1 13H5L6 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/></svg>',
    admin: '<svg class="nav-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
  };

  window.toggleSidebar = function() {
    var sb = document.getElementById('sidebar');
    if (sb) sb.classList.toggle('collapsed');
  };

  window.openDownloadModal = function() {
    var existing = document.getElementById('dl-modal');
    if (existing) {
      existing.style.display = 'flex';
      return;
    }
    var modal = document.createElement('div');
    modal.id = 'dl-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9999;display:flex;align-items:center;justify-content:center;';
    modal.innerHTML =
      '<div style="background:#fff;padding:24px;border-radius:4px;max-width:420px;width:90%;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,0.3);">' +
        '<img src="/images/Monoblox.png" alt="Monoblox" style="height:54px;margin-bottom:10px;" />' +
        '<h3 style="font-size:20px;margin-bottom:8px;">Download Monoblox 2018 Client</h3>' +
        '<p style="font-size:13px;color:#555;line-height:1.5;margin-bottom:16px;">Install the 2018 Monoblox Player & Studio launcher to join servers directly from the website.</p>' +
        '<a href="/downloads/MonobloxPlayerLauncher.exe" download style="display:block;background:#02b757;color:#fff;font-weight:800;padding:11px;border-radius:3px;text-decoration:none;margin-bottom:8px;">⬇ Download Windows Client (.exe)</a>' +
        '<button type="button" class="secondary" style="width:100%;" onclick="document.getElementById(\'dl-modal\').style.display=\'none\'">Close</button>' +
      '</div>';
    document.body.appendChild(modal);
  };

  function getCachedUser() {
    try {
      return JSON.parse(localStorage.getItem('monoblox_cached_user') || 'null');
    } catch (e) {
      return null;
    }
  }

  function renderUserBar(u) {
    var userBar = document.getElementById('user-bar');
    if (!userBar) return;
    var dlBtn = '<button type="button" style="padding:4px 10px;font-size:12px;background:#02b757;" onclick="openDownloadModal()">⬇ Download</button>';
    if (u && u.username) {
      userBar.innerHTML =
        dlBtn +
        '<a href="/profile.html?id=' + u.id + '" style="color:#fff;text-decoration:none;"><strong>' + u.username + '</strong></a>' +
        '<span class="monos-badge">M$ ' + Number(u.monos || 0).toLocaleString() + '</span>' +
        '<button type="button" class="danger" style="padding:4px 9px;font-size:12px;" onclick="logoutUser()">Logout</button>';
    } else {
      userBar.innerHTML =
        dlBtn +
        '<a href="/index.html" style="color:#fff;font-weight:800;text-decoration:none;">Login / Sign Up</a>';
    }
  }

  function ensureChrome() {
    var nav = document.getElementById('navbar');
    if (!nav) {
      nav = document.createElement('div');
      nav.id = 'navbar';
      nav.className = 'navbar';
      document.body.insertBefore(nav, document.body.firstChild);
    }
    if (!nav.innerHTML.trim()) {
      nav.innerHTML =
        '<div class="nav-left">' +
          '<button type="button" class="hamburger-btn" title="Toggle Menu" onclick="toggleSidebar()">' + ICONS.menu + '</button>' +
          '<a href="/index.html" class="brand">' +
            '<img src="/images/Monoblox.png" alt="Monoblox" />' +
          '</a>' +
          '<div class="top-links">' +
            '<a href="/games.html">Games</a>' +
            '<a href="/catalog.html">Catalog</a>' +
            '<a href="/develop.html">Create</a>' +
            '<a href="/index.html">Monos</a>' +
          '</div>' +
          '<input class="top-search" placeholder="Search" onkeydown="if(event.key===\'Enter\') window.location.href=\'/members.html\'" />' +
        '</div>' +
        '<div id="user-bar" class="nav-right"></div>';
    }

    var cached = getCachedUser();
    renderUserBar(cached);

    var isHome = window.location.pathname === '/' || window.location.pathname.endsWith('/index.html');
    var sidebar = document.getElementById('sidebar');
    if (!sidebar && !isHome) {
      var layout = document.querySelector('.layout');
      if (!layout) {
        layout = document.createElement('div');
        layout.className = 'layout';
        var main = document.querySelector('.main-content');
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

    if (sidebar && !sidebar.innerHTML.trim()) {
      renderSidebarLinks(sidebar, cached, 0, 0);
    }
  }

  function renderSidebarLinks(sidebar, user, followers, invCount) {
    var path = window.location.pathname;
    var uidParam = user ? ('?id=' + user.id) : '';

    function item(href, matchPath, iconSvg, label, badgeHtml) {
      var activeClass = path.endsWith(matchPath) ? ' active' : '';
      return '<a href="' + href + '" class="nav-item' + activeClass + '">' +
        '<span class="nav-item-left">' + iconSvg + '<span>' + label + '</span></span>' +
        (badgeHtml || '') +
      '</a>';
    }

    var uname = user ? user.username : 'Monobloxian';
    var initial = uname.charAt(0).toUpperCase();
    var isStaff = user && (user.id === 1 || user.is_admin || (user.effective_role && user.effective_role !== 'user') || (user.staff_role && user.staff_role !== 'user'));
    var adminRow = isStaff ? item('/admin.html', '/admin.html', ICONS.admin, 'Admin Panel', '') : '';

    var followersPill = (followers && followers > 0) ? '<span class="nav-pill-blue">' + followers + '</span>' : '';
    var invPill = (invCount && invCount > 0) ? '<span class="nav-pill-dark">' + invCount + '</span>' : '';

    sidebar.style.display = 'block';
    sidebar.innerHTML =
      '<a href="/profile.html' + uidParam + '" class="sidebar-profile-row">' +
        '<div class="sidebar-mini-pic">' + initial + '</div>' +
        '<div class="sidebar-username">' + uname + '</div>' +
      '</a>' +
      item('/index.html', '/index.html', ICONS.home, 'Home', '') +
      item('/profile.html' + uidParam, '/profile.html', ICONS.profile, 'Profile', '') +
      item('/members.html', '/members.html', ICONS.friends, 'Friends', followersPill) +
      item('/avatar.html', '/avatar.html', ICONS.avatar, 'Avatar', '') +
      item('/profile.html' + uidParam + '#inventory', '/inventory', ICONS.inventory, 'Inventory', invPill) +
      item('/catalog.html', '/trade', ICONS.trade, 'Trade', '') +
      item('/groups.html', '/groups.html', ICONS.groups, 'Groups', '') +
      item('/develop.html', '/develop.html', ICONS.blog, 'Develop', '') +
      item('/catalog.html', '/catalog.html', ICONS.store, 'Official Store', '') +
      adminRow +
      '<a href="/catalog.html" class="sidebar-btn">Upgrade Now</a>';
  }

  window.initMonobloxPage = async function(requireLogin) {
    ensureChrome();

    try {
var res = await fetch('/api/me');
if (!res.ok) {
localStorage.removeItem('monoblox_cached_user');
localStorage.removeItem('monoblox_token');
renderUserBar(null);
if (requireLogin) window.location.href = '/index.html';
return null;
}
var data = await res.json();
var u = data.user;
try { localStorage.setItem('monoblox_cached_user', JSON.stringify(u)); } catch (e) {}
renderUserBar(u);
var sidebar = document.getElementById('sidebar');
if (sidebar) {
renderSidebarLinks(sidebar, u, data.followers, (data.inventory || []).length);
}
return data;
} catch (err) {
console.error('Navbar auth check error:', err);
return null;
}
};
window.logoutUser = async function() {
localStorage.removeItem('monoblox_cached_user');
localStorage.removeItem('monoblox_token');
await fetch('/api/logout', { method: 'POST' });
window.location.href = '/index.html';
};
if (document.readyState === 'loading') {
document.addEventListener('DOMContentLoaded', function() {
ensureChrome();
if (!window._monobloxInitCalled) {
window._monobloxInitCalled = true;
window.initMonobloxPage(false);
}
});
} else {
ensureChrome();
setTimeout(function() {
if (!window._monobloxInitCalled) {
window._monobloxInitCalled = true;
window.initMonobloxPage(false);
}
}, 50);
}
})();
