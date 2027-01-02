// A clock for a page you're not looking at. Browsers slow a hidden page's own timers down to once a
// minute, and the room is hidden exactly when you've drifted. Workers keep their pace.
setInterval(() => postMessage(0), 1000);
