import _s from 'libsodium-wrappers-sumo';
await _s.ready; const s=_s;
const hex=(u)=>s.to_hex(u), utf8=(t)=>s.from_string(t);
const seq=(n,start=0)=>Uint8Array.from({length:n},(_,i)=>(start+i)&255);
const V={generatedWith:'libsodium-wrappers-sumo 0.8.4 (libsodium '+s.SODIUM_VERSION_STRING+')', notes:'All byte values are lowercase hex. Strings are UTF-8. Inputs are fixed test values, never use them in the app.'};
const passphrase='correct horse battery staple', salt=seq(16,0x10);
const OPS=3, MEM=64*1024*1024;
const master=s.crypto_pwhash(32,passphrase,salt,OPS,MEM,s.crypto_pwhash_ALG_ARGON2ID13);
V.argon2id={passphrase,salt:hex(salt),opslimit:OPS,memlimit:MEM,alg:'argon2id13 (crypto_pwhash_ALG_ARGON2ID13)',outlen:32,master:hex(master)};
const kek=s.crypto_kdf_derive_from_key(32,1,'tenggoPW',master);
const authKey=s.crypto_kdf_derive_from_key(32,2,'tenggoPW',master);
V.passphraseKdf={alg:'crypto_kdf_derive_from_key',context:'tenggoPW',master:hex(master),kek:{id:1,key:hex(kek)},authKey:{id:2,key:hex(authKey)},authHashSha256:hex(s.crypto_hash_sha256(authKey))};
const vaultKey=seq(32,0x80), nonce=seq(24,0x40);
const item={id:'5f0c2c3e-6a1b-4d2e-9f00-7a1c2b3d4e5f',kind:'entry',vkVersion:1,schema:1};
const aad=`tenggo/item/v1|${item.id}|${item.kind}|${item.vkVersion}|${item.schema}`;
const payload=JSON.stringify({schema:1,date:'2026-11-30',loggedAt:'2026-11-30T17:42:00+07:00',editedAt:'2026-11-30T17:48:00+07:00',did:'Retrained the scoring baseline.',software:['Python','Jupyter'],softwareNote:null,instructions:[]});
const ct=s.crypto_aead_xchacha20poly1305_ietf_encrypt(utf8(payload),utf8(aad),null,nonce,vaultKey);
V.itemEncryption={alg:'crypto_aead_xchacha20poly1305_ietf',vaultKey:hex(vaultKey),nonce:hex(nonce),aad,plaintext:payload,ciphertext:hex(ct),tamperCheck:'Changing any byte of aad, nonce or ciphertext must make decryption fail.'};
const ALPH='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const b32=(b)=>{let bits=0,val=0,out='';for(const x of b){val=((val<<8)|x)&0xffff;bits+=8;while(bits>=5){out+=ALPH[(val>>>(bits-5))&31];bits-=5;}} if(bits>0) out+=ALPH[(val<<(5-bits))&31]; return out;};
const rk=Uint8Array.from([0x3a,0x91,0x5c,0x07,0xee,0x42,0x19,0xb8,0x6d,0x05,0xf3,0x2a,0x8c,0x71,0xd4]);
const rkText=b32(rk); const rkFmt=rkText.match(/.{4}/g).join('-');
const recoverySalt=seq(16,0x20);
const rMaster=s.crypto_generichash(32,rk,recoverySalt);
const rWrapKey=s.crypto_kdf_derive_from_key(32,1,'tenggoRK',rMaster);
const rAuthKey=s.crypto_kdf_derive_from_key(32,2,'tenggoRK',rMaster);
const rNonce=seq(24,0x60); const rAad='tenggo/recovery-wrap/v1|vk=1';
const rWrap=s.crypto_aead_xchacha20poly1305_ietf_encrypt(vaultKey,utf8(rAad),null,rNonce,rWrapKey);
V.recoveryKey={bytes:hex(rk),encoding:'Crockford base32, alphabet 0123456789ABCDEFGHJKMNPQRSTVWXYZ, big-endian bit order; 15 bytes -> 24 characters, shown in groups of 4 with dashes',text:rkText,display:rkFmt,
 parsing:'Uppercase, drop spaces and dashes, map O to 0 and I, L to 1, then decode. Reject anything that is not 24 characters.',
 recoverySalt:hex(recoverySalt),recoveryMaster:{alg:'crypto_generichash (BLAKE2b-256), message = the 15 key bytes, key = recovery_salt',value:hex(rMaster)},
 context:'tenggoRK',wrapKey:{id:1,key:hex(rWrapKey)},authKey:{id:2,key:hex(rAuthKey)},recoveryAuthHashSha256:hex(s.crypto_hash_sha256(rAuthKey)),
 wrap:{alg:'crypto_aead_xchacha20poly1305_ietf',plaintext:'the vault key from itemEncryption',nonce:hex(rNonce),aad:rAad,ciphertext:hex(rWrap)}};
const devSeed=seq(32,0xa0);
const boxSeed=s.crypto_kdf_derive_from_key(32,1,'tenggoDV',devSeed);
const signSeed=s.crypto_kdf_derive_from_key(32,2,'tenggoDV',devSeed);
const boxKp=s.crypto_box_seed_keypair(boxSeed), signKp=s.crypto_sign_seed_keypair(signSeed);
const deviceId='d-0001';
const dNonce=seq(24,0x30); const dAad=`tenggo/device-wrap/v1|${deviceId}`;
const dWrap=s.crypto_aead_xchacha20poly1305_ietf_encrypt(devSeed,utf8(dAad),null,dNonce,kek);
V.deviceKeys={deviceSeed:hex(devSeed),context:'tenggoDV',deviceId,x25519:{alg:'crypto_box_seed_keypair',seedId:1,seed:hex(boxSeed),publicKey:hex(boxKp.publicKey),privateKey:hex(boxKp.privateKey)},
 ed25519:{alg:'crypto_sign_seed_keypair',seedId:2,seed:hex(signSeed),publicKey:hex(signKp.publicKey)},
 localWrapWeb:{alg:'crypto_aead_xchacha20poly1305_ietf',key:'passphraseKdf.kek',plaintext:'deviceSeed',nonce:hex(dNonce),aad:dAad,ciphertext:hex(dWrap)}};
const prfOutput=seq(32,0xe0), prfKey=s.crypto_kdf_derive_from_key(32,1,'tenggoPK',prfOutput);
const pNonce=seq(24,0x70), pAad=`tenggo/device-wrap-prf/v1|${deviceId}`;
V.passkeyPrf={prfInput:`tenggo/passkey-prf/v1|${deviceId}`,prfOutput:hex(prfOutput),context:'tenggoPK',prfKey:{id:1,key:hex(prfKey)},
 wrap:{alg:'crypto_aead_xchacha20poly1305_ietf',plaintext:'deviceKeys.deviceSeed',nonce:hex(pNonce),aad:pAad,ciphertext:hex(s.crypto_aead_xchacha20poly1305_ietf_encrypt(devSeed,utf8(pAad),null,pNonce,prfKey))}};
const localKey=s.crypto_kdf_derive_from_key(32,3,'tenggoDV',devSeed);
const lNonce=seq(24,0x90), lAad=`tenggo/recovery-key-local/v1|${deviceId}`;
V.recoveryKeyLocal={context:'tenggoDV',localKey:{id:3,key:hex(localKey)},
 wrap:{alg:'crypto_aead_xchacha20poly1305_ietf',plaintext:'recoveryKey.bytes',nonce:hex(lNonce),aad:lAad,ciphertext:hex(s.crypto_aead_xchacha20poly1305_ietf_encrypt(rk,utf8(lAad),null,lNonce,localKey))}};
const sealed=s.crypto_box_seal(vaultKey,boxKp.publicKey);
const opened=s.crypto_box_seal_open(sealed,boxKp.publicKey,boxKp.privateKey);
if(hex(opened)!==hex(vaultKey)) throw new Error('seal');
V.vaultSeal={alg:'crypto_box_seal',recipientPublicKey:hex(boxKp.publicKey),sealed:hex(sealed),opensTo:hex(vaultKey),
 note:'Sealing is randomized, so tests open this ciphertext instead of comparing a fresh seal.'};
const requestId='req-7f3a';
const msg=new Uint8Array([...utf8('tenggo/approval-code/v1|'),...boxKp.publicKey,...signKp.publicKey,...utf8(requestId)]);
const h=s.crypto_generichash(32,msg,null);
const n=(((h[0]<<24)>>>0)+(h[1]<<16)+(h[2]<<8)+h[3]);
const code=String(n%1000000).padStart(6,'0');
V.approvalCode={input:"UTF-8 'tenggo/approval-code/v1|' || x25519 public key (32 bytes) || ed25519 public key (32 bytes) || UTF-8 request id",
 requestId,blake2b256:hex(h),rule:'first 4 bytes as an unsigned big-endian integer, mod 1000000, left-padded to 6 digits, shown as 3 + 3',code,display:code.slice(0,3)+' '+code.slice(3)};
const challenge=seq(32,0xc0);
const sigMsg=`tenggo/login/v1|${deviceId}|${s.to_base64(challenge,s.base64_variants.URLSAFE_NO_PADDING)}`;
const sig=s.crypto_sign_detached(utf8(sigMsg),signKp.privateKey);
V.loginSignature={alg:'crypto_sign_detached (Ed25519)',deviceId,challenge:hex(challenge),challengeEncoding:'base64url without padding',message:sigMsg,signature:hex(sig)};
const apprMsg=new Uint8Array([...utf8(`tenggo/approve/v1|${requestId}|vk=1|`),...sealed]);
const apprSig=s.crypto_sign_detached(apprMsg,signKp.privateKey);
V.approvalSignature={alg:'crypto_sign_detached (Ed25519)',message:"UTF-8 'tenggo/approve/v1|<requestId>|vk=<vkVersion>|' || sealed bytes from vaultSeal",requestId,signerPublicKey:hex(signKp.publicKey),signature:hex(apprSig)};
const statusT=Date.UTC(2026,10,30,10,0,0)/1000;
const statusMsg=`tenggo/status/v1|${deviceId}|${statusT}`;
V.statusSignature={alg:'crypto_sign_detached (Ed25519)',deviceId,unixSeconds:statusT,message:statusMsg,signature:hex(s.crypto_sign_detached(utf8(statusMsg),signKp.privateKey))};
const fakeSecret=seq(32,0x00), emailNorm='gio@example.com';
const fake=s.crypto_auth_hmacsha256(utf8(emailNorm),fakeSecret).slice(0,16);
const codeSecret=seq(32,0x01);
const codeHash=s.crypto_auth_hmacsha256(utf8(`${emailNorm}:482913`),codeSecret);
V.server={emailNormalization:'trim, then lowercase. No dot or plus stripping.',
 fakeSalt:{alg:'HMAC-SHA256(FAKE_SALT_SECRET, email_norm), first 16 bytes',secret:hex(fakeSecret),email:emailNorm,salt:hex(fake)},
 fakeRecoverySalt:{alg:'HMAC-SHA256(HMAC-SHA256(FAKE_SALT_SECRET, "tenggo/fake-recovery-salt/v1"), email_norm), first 16 bytes',secret:hex(fakeSecret),email:emailNorm,salt:hex(s.crypto_auth_hmacsha256(utf8(emailNorm),s.crypto_auth_hmacsha256(utf8('tenggo/fake-recovery-salt/v1'),fakeSecret)).slice(0,16))},
 emailCodeHash:{alg:'HMAC-SHA256(EMAIL_CODE_SECRET, email_norm + ":" + code)',secret:hex(codeSecret),email:emailNorm,code:'482913',hash:hex(codeHash)}};
// Device roster and rotation proof (crypto-spec §9, §10).
function rosterVectors(s, vaultKey, devicesIn) {
  const hex=(u)=>s.to_hex(u), utf8=(t)=>s.from_string(t), b64=(u)=>s.to_base64(u,s.base64_variants.URLSAFE_NO_PADDING);
  const rosterKey=s.crypto_kdf_derive_from_key(32,1,'tenggoVK',vaultKey);
  const rotationKey=s.crypto_kdf_derive_from_key(32,2,'tenggoVK',vaultKey);
  const devices=[...devicesIn].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const encoding=`tenggo/roster/v1|vk=1|v=2`+devices.map((d)=>`\n${d.id}|${b64(d.box)}|${b64(d.sign)}`).join('');
  const mac=s.crypto_generichash(32,utf8(encoding),rosterKey);
  const newVaultKey=Uint8Array.from({length:32},(_,i)=>(0x90+i)&255);
  const keyHash=s.crypto_generichash(32,newVaultKey,null);
  const proofMsg=new Uint8Array([...utf8('tenggo/rotation/v1|vk=2|'),...keyHash]);
  const proof=s.crypto_generichash(32,proofMsg,rotationKey);
  return {
    roster:{context:'tenggoVK',rosterKey:{id:1,key:hex(rosterKey)},vkVersion:1,version:2,
      devices:devices.map((d)=>({id:d.id,boxPublicKey:b64(d.box),signPublicKey:b64(d.sign)})),
      encoding,encodingRule:"UTF-8 'tenggo/roster/v1|vk=<vkVersion>|v=<version>', then for each device sorted by id (byte order): '\n<id>|<X25519 public key, base64url no padding>|<Ed25519 public key, base64url no padding>'",
      mac:{alg:'crypto_generichash (BLAKE2b-256), message = the encoding, key = rosterKey',value:hex(mac)}},
    rotationProof:{context:'tenggoVK',rotationKey:{id:2,key:hex(rotationKey),of:'the old vault key (itemEncryption.vaultKey)'},newVkVersion:2,newVaultKey:hex(newVaultKey),
      newKeyHash:{alg:'crypto_generichash (BLAKE2b-256), no key',value:hex(keyHash)},
      message:"UTF-8 'tenggo/rotation/v1|vk=<newVkVersion>|' || newKeyHash (32 bytes)",
      proof:{alg:'crypto_generichash (BLAKE2b-256), message as above, key = rotationKey',value:hex(proof)}},
  };
}
Object.assign(V, rosterVectors(s, vaultKey, [
  {id:'d-0002',box:Uint8Array.from({length:32},(_,i)=>0x11+i),sign:Uint8Array.from({length:32},(_,i)=>0x51+i)},
  {id:deviceId,box:boxKp.publicKey,sign:signKp.publicKey},
]));
console.log(JSON.stringify(V,null,2));
