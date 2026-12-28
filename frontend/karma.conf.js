const chromeLauncher = require('karma-chrome-launcher');
const BaseChromeHeadless = chromeLauncher['launcher:ChromeHeadless'][1];

function SafeChromeHeadless(baseBrowserDecorator, args) {
  const nextArgs = Object.assign({}, args);
  const flags = Array.isArray(nextArgs.flags) ? nextArgs.flags.slice() : [];
  if (!flags.includes('--no-sandbox')) flags.push('--no-sandbox');
  nextArgs.flags = flags;
  BaseChromeHeadless.call(this, baseBrowserDecorator, nextArgs);
}
SafeChromeHeadless.prototype = BaseChromeHeadless.prototype;
SafeChromeHeadless.$inject = ['baseBrowserDecorator', 'args'];

module.exports = function (config) {
  config.set({
    basePath: '',
    frameworks: ['jasmine'],
    plugins: [
      require('karma-jasmine'),
      Object.assign({}, chromeLauncher, {
        'launcher:ChromeHeadless': ['type', SafeChromeHeadless],
      }),
      require('karma-jasmine-html-reporter'),
      require('karma-coverage'),
    ],
    client: {
      jasmine: {},
      clearContext: false,
    },
    jasmineHtmlReporter: {
      suppressAll: true,
    },
    coverageReporter: {
      dir: require('node:path').join(__dirname, './coverage/frontend'),
      subdir: '.',
      reporters: [{ type: 'html' }, { type: 'text-summary' }],
    },
    customLaunchers: {
      ChromeHeadlessCI: {
        base: 'ChromeHeadless',
        flags: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
      },
    },
    browsers: ['ChromeHeadless'],
    restartOnFileChange: true,
  });
};
