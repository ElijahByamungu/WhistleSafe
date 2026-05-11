"use strict";

/**
 * crypto.js — Browser-side cryptographic helpers
 *
 * Wire format for every encrypted blob:
 *   base64url( ephemeral_pk[32] | nonce[24] | nacl_box_ciphertext[n+16] )
 *
 * The journalist CLI splits at fixed offsets and decrypts with PyNaCl Box.
 * No BLAKE2b — nonce is random, not derived.
 *
 * Zero DOM dependencies. Load before submit.js / journalist.js.
 */

// ── Base64url helpers ────────────────────────────────────────────────────────
// URL-safe, no padding — matches Python's urlsafe_b64encode(x).rstrip(b'=')

function b64urlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function b64urlDecode(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  while (str.length % 4) str += "=";
  const bin   = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ── Passphrase generation ─────────────────────────────────────────────────────
// Generates a memorable 4-word passphrase from a curated wordlist.
// Sent to the server (which hashes it with bcrypt) and displayed to the source.

const _WORDS = [
  "able","acid","aged","also","area","army","atom","aunt","back","ball",
  "bank","base","bath","beam","bean","bear","beat","bell","belt","best",
  "bird","bite","blue","boat","bold","bone","book","boom","boot","born",
  "both","bowl","bulk","burn","bush","calm","came","cape","card","care",
  "cart","cave","cell","chat","chip","city","clam","clay","clip","club",
  "coal","coat","code","coil","cold","cone","cool","copy","cord","cork",
  "corn","cost","crew","crop","cure","curl","dark","dart","data","date",
  "dawn","deal","dean","debt","deck","deed","deer","deny","desk","dew",
  "dice","diet","disk","dive","door","dorm","dove","down","draw","drum",
  "dual","dune","dust","duty","each","earl","ease","east","edge","emit",
  "even","exam","face","fact","fail","fair","fall","fame","farm","fate",
  "fawn","feed","feel","fell","felt","file","fill","film","find","fire",
  "firm","fish","fist","flag","flat","flew","flip","flow","foam","fold",
  "folk","fond","font","food","foot","ford","fork","form","fort","fowl",
  "free","from","fuel","full","fund","fuse","gain","gale","gall","game",
  "gang","gate","gave","gaze","gear","germ","gift","give","glad","glow",
  "glue","goal","gold","golf","good","gown","gray","grew","grid","grim",
  "grip","grit","gulf","gust","hall","halt","hand","hang","hard","hare",
  "harm","harp","hash","haul","hawk","head","heap","heat","heel","helm",
  "help","herb","hide","high","hill","hint","hire","hold","hole","home",
  "hook","hope","horn","host","hull","hunt","husk","icon","idle","inch",
  "iris","iron","isle","itch","jade","jail","join","jump","just","keen",
  "keep","kite","knit","knob","know","lace","lake","lamp","land","lane",
  "lark","last","late","lawn","leaf","lean","leap","lend","lens","levy",
  "lift","like","lily","lime","line","link","lion","list","live","loft",
  "loom","loop","lore","lure","lynx","mace","mail","main","make","mane",
  "many","mark","mars","mask","mast","math","maze","meal","meet","melt",
  "mesa","mesh","mist","mode","mole","moon","moor","more","moss","move",
  "much","mule","muse","myth","nail","navy","near","nest","news","next",
  "node","noon","norm","note","null","oath","open","orca","oval","oven",
  "over","pace","pack","page","palm","park","part","pass","past","path",
  "pave","peak","peel","peg","pelt","pick","pier","pile","pill","pine",
  "ping","pipe","plan","plum","plus","poem","poet","poll","pond","pool",
  "pore","port","post","pour","prey","prop","pull","pump","push","rack",
  "rage","rail","rain","rake","ramp","rang","rank","rave","read","real",
  "reef","reed","reel","rely","rent","rest","rice","rich","ride","rift",
  "ring","rise","risk","road","roam","robe","rock","role","roll","roof",
  "room","root","rope","rose","ruin","rule","rune","rush","rust","sage",
  "sail","salt","sand","sang","sash","save","scan","seal","seed","seek",
  "self","send","shed","ship","silk","sing","sink","site","size","skew",
  "skip","slab","slag","slap","slew","slim","slip","slow","slug","snap",
  "snow","soak","soar","sock","soil","sole","some","song","sort","soul",
  "soup","span","spin","spit","spur","star","stay","stem","step","stew",
  "stir","stop","such","suit","sulk","sung","sunk","swap","sway","swim",
  "sync","tail","tale","tall","tame","tang","tank","tape","task","team",
  "tear","teal","tent","term","text","than","them","then","this","thorn",
  "tide","tile","time","tint","tiny","tire","toil","toll","tone","tool",
  "torn","toss","tour","town","tram","trap","tree","trim","trio","trip",
  "trot","true","tube","tuft","tune","turf","turn","twin","type","unit",
  "upon","used","vane","vast","veil","vein","vent","verb","vest","view",
  "vine","vise","void","volt","vow","wade","waft","wage","wake","wall",
  "wand","ward","warp","wary","wave","weld","well","west","wick","wide",
  "wild","will","wilt","wind","wine","wing","wire","wise","wisp","with",
  "woke","wolf","worm","worn","wove","wrap","wren","writ","yard","yoke",
  "zero","zinc","zone","zoom"
];

function generatePassphrase() {
  const words = [];
  const pool  = [..._WORDS];
  for (let i = 0; i < 4; i++) {
    // Crypto-random index
    const idx = Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 0xFFFFFFFF) * pool.length);
    words.push(pool.splice(idx, 1)[0]);
  }
  return words.join(" ");
}

// ── Public key fetch ──────────────────────────────────────────────────────────
async function fetchPublicKey() {
  const resp = await fetch("/api/public-key");
  if (!resp.ok) throw new Error("Could not load public key from server.");
  const { public_key } = await resp.json();
  return public_key; // base64url string, 44 chars
}

// ── Encryption ────────────────────────────────────────────────────────────────
/**
 * Encrypt bytes for the journalist's public key.
 * Returns base64url: ephemeral_pk[32] | nonce[24] | ciphertext[n+16]
 */
function encryptBytes(plaintext, recipientPkB64) {
  const recipientPk = b64urlDecode(recipientPkB64);
  if (recipientPk.length !== 32) throw new Error("Invalid public key — expected 32 bytes.");

  const ephemeral   = nacl.box.keyPair();
  const nonce       = nacl.randomBytes(nacl.box.nonceLength); // 24 bytes
  const ciphertext  = nacl.box(plaintext, nonce, recipientPk, ephemeral.secretKey);

  if (!ciphertext) throw new Error("Encryption failed.");

  const blob = new Uint8Array(32 + 24 + ciphertext.length);
  blob.set(ephemeral.publicKey, 0);
  blob.set(nonce, 32);
  blob.set(ciphertext, 56);

  return b64urlEncode(blob);
}

function encryptMessage(message, recipientPkB64) {
  return encryptBytes(new TextEncoder().encode(message), recipientPkB64);
}

async function encryptFile(file, recipientPkB64) {
  const buf  = await file.arrayBuffer();
  const data = encryptBytes(new Uint8Array(buf), recipientPkB64);
  return { name: file.name, data };
}

// ── Decryption (journalist dashboard) ────────────────────────────────────────
/**
 * Decrypt a ciphertext blob using the journalist's private key.
 * Wire format: ephemeral_pk[32] | nonce[24] | ciphertext[n+16]
 */
function decryptMessage(ciphertextB64, privateKeyB64) {
  const blob = b64urlDecode(ciphertextB64);
  if (blob.length < 72) throw new Error("Ciphertext too short.");

  const ephemeralPk = blob.slice(0, 32);
  const nonce       = blob.slice(32, 56);
  const ct          = blob.slice(56);
  const sk          = b64urlDecode(privateKeyB64);

  if (sk.length !== 32) throw new Error("Invalid private key — expected 32 bytes.");

  const plain = nacl.box.open(ct, nonce, ephemeralPk, sk);
  if (!plain) throw new Error("Decryption failed — wrong key or corrupted data.");

  return new TextDecoder().decode(plain);
}

// ── Exports ───────────────────────────────────────────────────────────────────
window.WhistleCrypto = {
  fetchPublicKey,
  generatePassphrase,
  encryptMessage,
  encryptFile,
  decryptMessage,
  b64urlEncode,
  b64urlDecode,
};
