// The unlock window: the passkey, and adding one with a code made on the mini.
const $ = id => document.getElementById(id);
const say = text => ($('state').textContent = text);
const to_text = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const to_bytes = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function post(url, body = {}) {
    const res = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
    const value = await res.json();
    if (!res.ok) throw new Error(value.error);
    return value;
}
const ids = have => have.map(id => ({ type: 'public-key', id: to_bytes(id) }));

async function unlock() {
    const { challenge, rp_id, have } = await post('/api/unlock/options');
    if (!have.length) {
        $('add').open = true;
        return say('No passkey yet: add one below.');
    }
    const { id, response } = await navigator.credentials.get({
        publicKey: { challenge: to_bytes(challenge), rpId: rp_id, allowCredentials: ids(have), userVerification: 'required' }
    });
    const { token } = await post('/api/unlock', {
        id,
        client_data: to_text(response.clientDataJSON),
        authenticator_data: to_text(response.authenticatorData),
        signature: to_text(response.signature)
    });
    if (!window.opener) return say('Unlocked, but this window wasn’t opened from the chat. Unlock from there.');
    window.opener.postMessage({ token }, location.origin);
    window.close();
}

async function add() {
    const { challenge, rp_id, have } = await post('/api/passkeys/options');
    const { id, response } = await navigator.credentials.create({
        publicKey: {
            challenge: to_bytes(challenge),
            rp: { id: rp_id, name: 'Full chat' },
            user: { id: new TextEncoder().encode('owner'), name: 'owner', displayName: 'Owner' },
            pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
            excludeCredentials: ids(have),
            authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' }
        }
    });
    await post('/api/passkeys', {
        code: $('code').value,
        id,
        client_data: to_text(response.clientDataJSON),
        authenticator_data: to_text(response.getAuthenticatorData()),
        public_key: to_text(response.getPublicKey())
    });
    $('code').value = '';
    $('add').open = false;
    say('Passkey added. You can unlock now.');
}

const run = work => work().catch(e => say(e.name === 'NotAllowedError' ? 'Cancelled.' : e.message));
$('unlock').addEventListener('click', () => run(unlock));
$('add-form').addEventListener('submit', event => {
    event.preventDefault();
    run(add);
});
