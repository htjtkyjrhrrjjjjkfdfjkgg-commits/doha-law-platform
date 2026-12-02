const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const session = require("express-session");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, "[]");

const readUsers = () => JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
const saveUsers = users => fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));

const ROOMS_FILE = path.join(DATA_DIR, "rooms.json");
if (!fs.existsSync(ROOMS_FILE)) fs.writeFileSync(ROOMS_FILE, "[]");
const readRooms = () => JSON.parse(fs.readFileSync(ROOMS_FILE, "utf8"));
const saveRooms = rooms => fs.writeFileSync(ROOMS_FILE, JSON.stringify(rooms, null, 2));

const hashPassword = (password, salt = crypto.randomBytes(16).toString("hex")) => {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
};
const verifyPassword = (password, user) => {
  const actual = crypto.scryptSync(password, user.salt, 64);
  const expected = Buffer.from(user.passwordHash, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
};

app.use(express.json({ limit: "30kb" }));
const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: false, maxAge: 1000 * 60 * 60 * 12 }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}
function requireLogin(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "سجّل الدخول أولاً" });
  next();
}
function requireAdmin(req, res, next) {
  const user = readUsers().find(u => u.id === req.session.userId);
  if (!user || user.role !== "admin") return res.status(403).json({ error: "هذه الصلاحية للمدير فقط" });
  next();
}

app.post("/api/register", (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 40);
  const email = String(req.body.email || "").trim().toLowerCase().slice(0, 120);
  const password = String(req.body.password || "");
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
    return res.status(400).json({ error: "أدخل اسماً وبريداً صحيحاً وكلمة مرور من 8 أحرف على الأقل" });
  }
  const users = readUsers();
  if (users.some(u => u.email === email)) return res.status(409).json({ error: "هذا البريد مسجل بالفعل" });
  const creds = hashPassword(password);
  const user = { id: crypto.randomUUID(), name, email, role: "student", ...{ salt: creds.salt, passwordHash: creds.hash }, createdAt: new Date().toISOString() };
  users.push(user); saveUsers(users);
  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
});

app.post("/api/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = readUsers().find(u => u.email === email);
  if (!user || !verifyPassword(password, user)) return res.status(401).json({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" });
  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
});

app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get("/api/me", (req, res) => {
  const user = readUsers().find(u => u.id === req.session.userId);
  res.json({ user: user ? publicUser(user) : null });
});
app.get("/api/users", requireLogin, requireAdmin, (req, res) => {
  res.json({ users: readUsers().map(publicUser) });
});
app.post("/api/users/:id/role", requireLogin, requireAdmin, (req, res) => {
  const role = String(req.body.role || "");
  if (!["student", "teacher", "admin"].includes(role)) return res.status(400).json({ error: "نوع الحساب غير صالح" });
  const users = readUsers();
  const user = users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "المستخدم غير موجود" });
  user.role = role; saveUsers(users);
  res.json({ user: publicUser(user) });
});



// إدارة الطلاب: المدير فقط
app.post("/api/admin/students", requireLogin, requireAdmin, (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 40);
  const email = String(req.body.email || "").trim().toLowerCase().slice(0, 120);
  const password = String(req.body.password || "");

  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
    return res.status(400).json({ error: "أدخل اسماً وبريداً صحيحاً وكلمة مرور من 8 أحرف على الأقل" });
  }

  const users = readUsers();
  if (users.some(u => u.email === email)) {
    return res.status(409).json({ error: "هذا البريد مسجل بالفعل" });
  }

  const creds = hashPassword(password);
  const student = {
    id: crypto.randomUUID(),
    name,
    email,
    role: "student",
    salt: creds.salt,
    passwordHash: creds.hash,
    createdAt: new Date().toISOString()
  };

  users.push(student);
  saveUsers(users);
  res.status(201).json({ user: publicUser(student) });
});

app.post("/api/admin/students/:id/update", requireLogin, requireAdmin, (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 40);
  const email = String(req.body.email || "").trim().toLowerCase().slice(0, 120);

  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "أدخل اسماً وبريداً صحيحاً" });
  }

  const users = readUsers();
  const student = users.find(u => u.id === req.params.id && u.role === "student");
  if (!student) return res.status(404).json({ error: "الطالب غير موجود" });

  if (users.some(u => u.id !== student.id && u.email === email)) {
    return res.status(409).json({ error: "هذا البريد مستخدم بالفعل" });
  }

  student.name = name;
  student.email = email;
  saveUsers(users);
  res.json({ user: publicUser(student) });
});

app.post("/api/admin/students/:id/delete", requireLogin, requireAdmin, (req, res) => {
  const users = readUsers();
  const student = users.find(u => u.id === req.params.id);

  if (!student) return res.status(404).json({ error: "المستخدم غير موجود" });
  if (student.role !== "student") {
    return res.status(403).json({ error: "يمكن حذف حسابات الطلاب فقط" });
  }

  saveUsers(users.filter(u => u.id !== student.id));

  for (const socket of io.sockets.sockets.values()) {
    if (socket.user && socket.user.id === student.id) socket.disconnect(true);
  }

  const rooms = readRooms();
  rooms.forEach(room => {
    if (Array.isArray(room.allowedUserIds)) {
      room.allowedUserIds = room.allowedUserIds.filter(id => id !== student.id);
    }
  });
  saveRooms(rooms);

  res.json({ ok: true });
});

app.get("/api/rooms", requireLogin, (req, res) => {
  const user = readUsers().find(u => u.id === req.session.userId);
  if (!user) return res.status(401).json({ error: "سجّل الدخول أولاً" });

  const rooms = readRooms().filter(room =>
    user.role === "admin" ||
    !Array.isArray(room.allowedUserIds) ||
    room.allowedUserIds.includes(user.id)
  );

  res.json({
    rooms: rooms.map(({ id, name, createdAt }) => ({ id, name, createdAt }))
  });
});

app.post("/api/rooms", requireLogin, requireAdmin, (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 80);
  if (name.length < 2) {
    return res.status(400).json({ error: "اكتب اسم الغرفة بشكل صحيح" });
  }

  const rooms = readRooms();
  const room = {
    id: crypto.randomUUID(),
    name,
    allowedUserIds: null,
    createdAt: new Date().toISOString()
  };

  rooms.push(room);
  saveRooms(rooms);
  res.status(201).json({
    room: { id: room.id, name: room.name, createdAt: room.createdAt }
  });
});

const recentMessages = [];
const activeSockets = new Map();

io.use((socket, next) => {
  const userId = socket.request.session?.userId;
  const user = userId && readUsers().find(u => u.id === userId);
  if (!user) return next(new Error("يجب تسجيل الدخول لاستخدام المحادثات"));
  socket.user = publicUser(user);
  next();
});

io.on("connection", socket => {
  socket.emit("سجل_الرسائل", recentMessages);

  socket.on("رسالة_جديدة", data => {
    const text = String(data?.text || "").trim().slice(0, 800);
    if (!text) return;
    const msg = {
      name: socket.user.name,
      text,
      time: new Date().toLocaleTimeString("ar-EG", {
        hour: "2-digit",
        minute: "2-digit"
      })
    };
    recentMessages.push(msg);
    if (recentMessages.length > 100) recentMessages.shift();
    io.emit("رسالة_جديدة", msg);
  });

  socket.on("دخول_غرفة_اتصال", async roomId => {
    try {
      const user = readUsers().find(u => u.id === socket.user.id);
      if (!user) {
        socket.emit("خطأ_الاتصال", "الحساب غير موجود");
        return;
      }

      const room = readRooms().find(r => r.id === roomId);
      if (!room) {
        socket.emit("خطأ_الاتصال", "الغرفة غير موجودة");
        return;
      }

      const allowed =
        user.role === "admin" ||
        !Array.isArray(room.allowedUserIds) ||
        room.allowedUserIds.includes(user.id);

      if (!allowed) {
        socket.emit("خطأ_الاتصال", "غير مسموح لك بدخول هذه الغرفة");
        return;
      }

      const oldRoomId = socket.data.callRoomId;
      if (oldRoomId) {
        const oldRoom = "call:" + oldRoomId;
        socket.to(oldRoom).emit("عضو_خرج_من_الاتصال", {
          socketId: socket.id
        });
        await socket.leave(oldRoom);
      }

      const callRoom = "call:" + room.id;
      socket.data.callRoomId = room.id;
      socket.user = publicUser(user);
      await socket.join(callRoom);

      socket.to(callRoom).emit("عضو_دخل_الاتصال", {
        socketId: socket.id,
        user: socket.user
      });

      const peers = [...(io.sockets.adapter.rooms.get(callRoom) || [])]
        .filter(id => id !== socket.id);

      socket.emit("قائمة_المشاركين", peers.map(id => ({
        socketId: id
      })));

      socket.emit("تم_دخول_الغرفة", {
        id: room.id,
        name: room.name
      });
    } catch (error) {
      socket.emit("خطأ_الاتصال", "تعذر دخول الغرفة");
    }
  });

  socket.on("مغادرة_غرفة_اتصال", async () => {
    const roomId = socket.data.callRoomId;
    if (!roomId) return;

    const callRoom = "call:" + roomId;
    socket.to(callRoom).emit("عضو_خرج_من_الاتصال", {
      socketId: socket.id
    });

    socket.data.callRoomId = null;
    await socket.leave(callRoom);
  });

  socket.on("إشارة_اتصال", payload => {
    const roomId = socket.data.callRoomId;
    if (!roomId || !payload ||
        typeof payload.to !== "string" ||
        !payload.signal ||
        typeof payload.signal !== "object") return;

    const target = io.sockets.sockets.get(payload.to);
    if (!target || target.data.callRoomId !== roomId) return;

    target.emit("إشارة_اتصال", {
      from: socket.id,
      signal: payload.signal
    });
  });

  socket.on("disconnecting", () => {
    const roomId = socket.data.callRoomId;
    if (!roomId) return;

    socket.to("call:" + roomId).emit("عضو_خرج_من_الاتصال", {
      socketId: socket.id
    });
  });
});

app.use(express.static(path.join(__dirname, "public")));
const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`منصة D/Doha El Zayet تعمل على http://localhost:${PORT}`));
