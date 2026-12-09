// accountHandoffTicket boundary inputs: ticket length/case, extra query params, address parts.
import assert from 'node:assert/strict';
import { accountHandoffTicket } from '../src/accountHandoffUri.ts';

const SCHEME = 'hypeproof-studio', T64 = 'a'.repeat(64);
const uri = (over = {}) => ({ scheme: SCHEME, authority: 'hypeproof.hypeproof-chat', path: '/account-handoff', query: `ticket=${T64}`, fragment: '', ...over });
const tests = {
  test_tc_0284_exact_link_returns_ticket() {
    assert.equal(accountHandoffTicket(uri(), SCHEME), T64);
  },
  test_tc_0285_63_and_65_char_tickets_are_rejected() {
    assert.equal(accountHandoffTicket(uri({ query: `ticket=${'a'.repeat(63)}` }), SCHEME), undefined);
    assert.equal(accountHandoffTicket(uri({ query: `ticket=${'a'.repeat(65)}` }), SCHEME), undefined);
  },
  test_tc_0286_uppercase_hex_is_rejected() {
    assert.equal(accountHandoffTicket(uri({ query: `ticket=A${'a'.repeat(63)}` }), SCHEME), undefined);
  },
  test_tc_0287_extra_param_before_or_after_is_rejected() {
    assert.equal(accountHandoffTicket(uri({ query: `ticket=${T64}&x=1` }), SCHEME), undefined);
    assert.equal(accountHandoffTicket(uri({ query: `x=1&ticket=${T64}` }), SCHEME), undefined);
  },
  test_tc_0288_other_path_or_authority_is_rejected() {
    assert.equal(accountHandoffTicket(uri({ path: '/other' }), SCHEME), undefined);
    assert.equal(accountHandoffTicket(uri({ authority: 'other.example' }), SCHEME), undefined);
  },
  test_tc_0289_fragment_or_empty_scheme_is_rejected() {
    assert.equal(accountHandoffTicket(uri({ fragment: '#x' }), SCHEME), undefined);
    assert.equal(accountHandoffTicket(uri({ scheme: '' }), ''), undefined);
  },
};
for (const [name, fn] of Object.entries(tests)) { fn(); console.log(`ok ${name}`); }
