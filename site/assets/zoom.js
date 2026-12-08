// Click-to-enlarge for screenshots on the Log Hub site and deck: medium-zoom 1.1.0 (pinned, SRI,
// loaded before this file by layout.mjs / the deck). Click an image to see it at full size over a
// page-coloured backdrop; click again, scroll or press Esc to close. Site-only — the in-app help
// never loads it (offline first).
(function () {
  'use strict';

  var SELECTOR = '.doc img, .page-features figure.shot img, .deck-shot img';

  function init() {
    if (typeof window.mediumZoom !== 'function') return;
    var images = document.querySelectorAll(SELECTOR);
    if (images.length === 0) return;
    // Inside the deck the slides sit in a CSS-scaled container, so zoom a copy appended to <body>
    // (medium-zoom clones the image when it has data-zoom-src) instead of the scaled original.
    for (var i = 0; i < images.length; i++) {
      var img = images[i];
      if (img.closest('.reveal') && !img.getAttribute('data-zoom-src')) {
        img.setAttribute('data-zoom-src', img.getAttribute('src'));
      }
    }
    var page = window.getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
    var zoom = window.mediumZoom(images, { margin: 24, background: page || '#f3f1ea' });
    // Esc closes an open image only — in the deck it would otherwise also open the slide overview.
    document.addEventListener(
      'keydown',
      function (e) {
        if (e.key === 'Escape' && document.querySelector('.medium-zoom--opened')) {
          e.stopImmediatePropagation();
          e.preventDefault();
          zoom.close();
        }
      },
      true,
    );
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
