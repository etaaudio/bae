// On a preset link's page (bestaudioenhancer.com/p#...), in Firefox and Safari: hand the link to
// background.js, which asks in BAE's own window. Chrome builds leave this out: the page sends it itself.
// data-bae on <html> tells the page BAE is here.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const send = () => {
    document.documentElement.dataset.bae = 'asking';
    Promise.resolve(api.runtime.sendMessage({ type: 'bae-preset', hash: location.hash.slice(1) })).catch(() => {});
  };
  send();
  addEventListener('hashchange', send); // another link opened in the same tab
})();
