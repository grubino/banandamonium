import $ from 'jquery';

// jQuery UI's dist build and older plugins (touch-punch) resolve jQuery from
// the global scope, so expose the bundled instance before those load.
window.$ = $;
window.jQuery = $;

export default $;
