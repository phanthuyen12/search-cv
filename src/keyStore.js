/**
 * Client API Key Store (JSON DB)
 * Issues and validates x-api-key credentials for external callers of /api/cv/*
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CLIENT_FILE = path.join(DATA_DIR, 'client_keys.json');

function ensureFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CLIENT_FILE)) fs.writeFileSync(CLIENT_FILE, '[]', 'utf8');
}

function readJson() {
  ensureFile();
  try {
    const data = JSON.parse(fs.readFileSync(CLIENT_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

function writeJson(data) {
  ensureFile();
  const tmpFile = `${CLIENT_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, CLIENT_FILE);
}

function listClientKeys() {
  return readJson();
}

function createClientKey(name = 'External App') {
  const keys = listClientKeys();
  const key = `cvhub_${crypto.randomBytes(18).toString('hex')}`;
  const record = {
    id: crypto.randomUUID(),
    name: String(name || 'External App').trim(),
    key,
    active: true,
    requestsCount: 0,
    createdAt: new Date().toISOString(),
    lastUsedAt: null
  };
  keys.push(record);
  writeJson(keys);
  return record;
}

function toggleClientKey(id, active) {
  const keys = listClientKeys();
  const item = keys.find((k) => k.id === id);
  if (!item) return null;
  item.active = Boolean(active);
  writeJson(keys);
  return item;
}

function deleteClientKey(id) {
  const keys = listClientKeys();
  const next = keys.filter((k) => k.id !== id);
  if (next.length === keys.length) return false;
  writeJson(next);
  return true;
}

function validateClientKey(apiKey) {
  const keys = listClientKeys();
  if (keys.length === 0) return { valid: true, mode: 'open' };
  const found = keys.find((k) => k.key === apiKey && k.active);
  if (!found) return { valid: false };
  found.requestsCount = (found.requestsCount || 0) + 1;
  found.lastUsedAt = new Date().toISOString();
  writeJson(keys);
  return { valid: true, client: found };
}

module.exports = {
  listClientKeys,
  createClientKey,
  toggleClientKey,
  deleteClientKey,
  validateClientKey
};
