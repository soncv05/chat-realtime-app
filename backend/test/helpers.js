// Helper cho test tích hợp: chạy với server thật (docker compose up) qua HTTP + Socket.IO
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';

export const BASE = process.env.API_URL ?? 'http://localhost:5000';

// PNG 1x1 hợp lệ
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export class Client {
  constructor() {
    this.cookie = '';
    this.sockets = [];
  }

  async request(method, path, { json, form } = {}) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    let body;
    if (form) body = form;
    else if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await fetch(BASE + path, { method, headers, body });
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      if (pair.slice(0, index) === 'jwt') {
        const value = pair.slice(index + 1);
        this.cookie = value ? `jwt=${value}` : '';
      }
    }
    const text = await res.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* body không phải JSON (file tải về) */
    }
    return { status: res.status, data, headers: res.headers };
  }

  get = (path) => this.request('GET', path);
  post = (path, json) => this.request('POST', path, { json });
  patch = (path, json) => this.request('PATCH', path, { json });
  put = (path, json) => this.request('PUT', path, { json });
  del = (path) => this.request('DELETE', path);
  upload = (method, path, form) => this.request(method, path, { form });

  // Kết nối socket và chờ server báo đã vào đủ room
  connect() {
    return new Promise((resolve, reject) => {
      const socket = io(BASE, {
        transports: ['websocket'],
        extraHeaders: this.cookie ? { cookie: this.cookie } : {},
        forceNew: true,
        reconnection: false,
      });
      const timer = setTimeout(() => reject(new Error('socket timeout')), 5000);
      socket.once('session:ready', () => {
        clearTimeout(timer);
        this.sockets.push(socket);
        resolve(socket);
      });
      socket.once('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  closeSockets() {
    for (const socket of this.sockets) socket.disconnect();
    this.sockets = [];
  }

  async send(conversationId, content, extra = {}) {
    return this.post(`/api/conversations/${conversationId}/messages`, { clientMessageId: randomUUID(), content, ...extra });
  }
}

let counter = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}.${Date.now()}.${process.pid}.${counter++}@test.dev`;

export async function newUser(fullName = 'Người Test') {
  const client = new Client();
  const res = await client.post('/api/auth/signup', { fullName, email: uniqueEmail(), password: 'secret123' });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  client.user = res.data;
  return client;
}

export async function login(email, password = '123456') {
  const client = new Client();
  const res = await client.post('/api/auth/signin', { email, password });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  client.user = res.data;
  return client;
}

export async function makeFriends(a, b) {
  const sent = await a.post('/api/friend-requests', { userId: b.user.id });
  assert.ok([200, 201].includes(sent.status), JSON.stringify(sent.data));
  if (sent.data.status === 'accepted') return;
  const accepted = await b.post(`/api/friend-requests/${sent.data.request.id}/accept`);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
}

export async function openPersonal(a, b) {
  const res = await a.post('/api/conversations', { type: 'personal', userId: b.user.id });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data;
}

export async function createGroup(owner, members, name = 'Nhóm test') {
  const res = await owner.post('/api/conversations', { type: 'group', name, memberIds: members.map((m) => m.user.id) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data;
}

// Chờ sự kiện thỏa predicate; đăng ký TRƯỚC khi thực hiện hành động
export function waitFor(socket, event, predicate = () => true, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Không nhận được sự kiện ${event}`));
    }, timeout);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

// Khẳng định KHÔNG nhận được sự kiện trong khoảng thời gian
export function expectNoEvent(socket, event, predicate = () => true, wait = 600) {
  return new Promise((resolve, reject) => {
    function handler(payload) {
      if (!predicate(payload)) return;
      socket.off(event, handler);
      reject(new Error(`Không mong đợi sự kiện ${event}: ${JSON.stringify(payload)}`));
    }
    socket.on(event, handler);
    setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, wait);
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function pngForm(field = 'files', name = 'anh.png', count = 1) {
  const form = new FormData();
  for (let i = 0; i < count; i++) form.append(field, new Blob([PNG_1X1], { type: 'image/png' }), name);
  return form;
}
