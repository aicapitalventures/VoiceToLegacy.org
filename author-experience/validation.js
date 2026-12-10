'use strict';
// Local synthetic workflow validation. Never an authorization or security boundary.
const VTLValidation = (() => {
  const require = (condition, message) => { if (!condition) throw new Error(message); };
  const text = (value, max, label, optional=false) => {
    require(typeof value === 'string', `${label} must be text.`);
    const result = value.trim();
    require((optional || result.length > 0) && result.length <= max, `${label} must contain ${optional?'0':'1'}–${max} characters.`);
    return result;
  };
  const oneOf = (value, allowed, label) => { require(allowed.includes(value), `Choose a valid ${label}.`); return value; };
  const index = (value, length) => { require(Number.isInteger(value) && value >= 0 && value < length, 'Invalid record selection.'); return value; };
  const confirmed = (value, message) => require(value === true, message);
  return Object.freeze({require,text,oneOf,index,confirmed});
})();
