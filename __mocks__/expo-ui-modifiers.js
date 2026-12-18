module.exports = new Proxy({}, { get: (_target, name) => (name === '__esModule' ? false : (...args) => ({ $type: name, args })) });
