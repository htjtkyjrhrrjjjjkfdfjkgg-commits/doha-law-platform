
let me=null, socket=null, localStream=null, peers=new Map(), micOn=true, cameraOn=true;
const $=id=>document.getElementById(id);
$("year").textContent=new Date().getFullYear();
async function api(url,body){const r=await fetch(url,{method:body?"POST":"GET",headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||"حدث خطأ");return d}
function showError(e){$("authError").textContent=e.message}
function page(id){
  ["home","courses","library","discussion","call","admin"].forEach(x=>$(x).classList.toggle("hidden",x!==id));
  if(id==="admin" && me && me.role==="admin"){
    loadUsers();
  }
}
async function enter(user){
me=user;
$("auth").classList.add("hidden");
$("mainNav").classList.remove("hidden");
$("welcome").textContent=`مرحباً ${user.name} — نوع الحساب: ${user.role==="admin"?"مدير":user.role==="teacher"?"معلم":"طالب"}`;
$("chatName").value=user.name;
$("adminTab").classList.toggle("hidden",user.role!=="admin");
$("roomAdmin").classList.toggle("hidden",user.role!=="admin");
page("home");
socket=io();
setupChat();
socket.on("خطأ_الاتصال", message => {
  leaveCall();
  $("callStatus").textContent="تعذر الاتصال: "+message;
});
socket.on("تم_دخول_الغرفة", room => {
  $("callStatus").textContent="أنت الآن داخل: "+room.name;
});
if(user.role==="admin")loadUsers();
loadRooms();
}
async function login(){try{const d=await api("/api/login",{email:$("loginEmail").value,password:$("loginPass").value});enter(d.user)}catch(e){showError(e)}}
async function register(){try{const d=await api("/api/register",{name:$("regName").value,email:$("regEmail").value,password:$("regPass").value});enter(d.user)}catch(e){showError(e)}}
async function logout(){leaveCall();if(socket)socket.disconnect();await api("/api/logout",{});location.reload()}
async function checkSession(){try{const d=await api("/api/me");if(d.user)enter(d.user)}catch(e){}}
function setupChat(){
  socket.on("سجل_الرسائل",a=>a.forEach(addMessage));
  socket.on("رسالة_جديدة",addMessage);
  $("chatForm").onsubmit=e=>{
    e.preventDefault();
    const text=$("chatText").value.trim();
    if(text){
      socket.emit("رسالة_جديدة",{text});
      $("chatText").value="";
    }
  };
}

async function createStudent(){
  const name=$("studentName").value.trim();
  const email=$("studentEmail").value.trim();
  const password=$("studentPassword").value;
  try{
    await api("/api/admin/students",{name,email,password});
    $("studentName").value="";
    $("studentEmail").value="";
    $("studentPassword").value="";
    alert("تمت إضافة الطالب بنجاح");
    await loadUsers();
  }catch(e){alert(e.message)}
}

async function loadUsers(){
  try{
    const d=await api("/api/users");
    $("userList").replaceChildren();

    d.users.forEach(u=>{
      const row=document.createElement("div");
      row.className="course";

      const label=document.createElement("div");
      label.textContent=`${u.name} — ${u.email} — ${
        u.role==="admin"?"مدير":u.role==="teacher"?"معلم":"طالب"
      }`;
      row.append(label);

      if(u.role==="student"){
        const edit=document.createElement("button");
        edit.textContent="تعديل البيانات";
        edit.onclick=async()=>{
          const name=prompt("اسم الطالب:",u.name);
          if(name===null)return;
          const email=prompt("البريد الإلكتروني:",u.email);
          if(email===null)return;
          try{
            await api("/api/admin/students/"+u.id+"/update",{name,email});
            await loadUsers();
            alert("تم تحديث بيانات الطالب");
          }catch(e){alert(e.message)}
        };

        const remove=document.createElement("button");
        remove.textContent="حذف الطالب";
        remove.onclick=async()=>{
          if(!confirm("هل أنت متأكد من حذف هذا الطالب؟"))return;
          try{
            await api("/api/admin/students/"+u.id+"/delete",{});
            await loadUsers();
            alert("تم حذف الطالب");
          }catch(e){alert(e.message)}
        };

        row.append(edit,remove);
      }else if(u.role==="teacher"){
        const select=document.createElement("select");
        ["teacher","student"].forEach(role=>{
          const option=document.createElement("option");
          option.value=role;
          option.textContent=role==="teacher"?"معلم":"طالب";
          select.append(option);
        });
        select.value=u.role;

        const update=document.createElement("button");
        update.textContent="تحديث الصلاحية";
        update.onclick=async()=>{
          try{
            await api("/api/users/"+u.id+"/role",{role:select.value});
            await loadUsers();
          }catch(e){alert(e.message)}
        };
        row.append(select,update);
      }

      $("userList").append(row);
    });
  }catch(e){alert(e.message)}
}

function makePeer(id){const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));pc.onicecandidate=e=>{if(e.candidate)socket.emit("إشارة_اتصال",{to:id,signal:{candidate:e.candidate}})};pc.ontrack=e=>{let v=$("video-"+id);if(!v){v=document.createElement("video");v.id="video-"+id;v.autoplay=true;v.playsInline=true;$("videos").append(v)}v.srcObject=e.streams[0]};pc.onconnectionstatechange=()=>{if(["failed","closed","disconnected"].includes(pc.connectionState)){pc.close();peers.delete(id);const v=$("video-"+id);if(v)v.remove()}};peers.set(id,pc);return pc}
async function loadRooms(){
  if(!me || !socket) return;
  const select=$("roomSelect");
  try {
    const data=await api("/api/rooms");
    select.replaceChildren();
    const first=document.createElement("option");
    first.value="";
    first.textContent=data.rooms.length?"اختر غرفة المحاضرة":"لا توجد غرف متاحة حالياً";
    select.append(first);
    data.rooms.forEach(room=>{
      const option=document.createElement("option");
      option.value=room.id;
      option.textContent=room.name;
      select.append(option);
    });
  } catch(e) {
    select.replaceChildren();
    const option=document.createElement("option");
    option.value="";
    option.textContent="تعذر تحميل الغرف";
    select.append(option);
    $("callStatus").textContent=e.message;
  }
}

async function createRoom(){
  if(!me || me.role!=="admin"){
    alert("إنشاء الغرف متاح للمدير فقط");
    return;
  }
  const name=$("newRoomName").value.trim();
  if(name.length<2){
    alert("اكتب اسم الغرفة بشكل صحيح");
    return;
  }
  try {
    await api("/api/rooms",{name});
    $("newRoomName").value="";
    await loadRooms();
    $("callStatus").textContent="تم إنشاء الغرفة بنجاح.";
  } catch(e) {
    alert(e.message);
  }
}

async function joinCall(){
  try {
    if(!socket) throw Error("سجّل الدخول أولاً");
    if(localStream) return;
    const roomId=$("roomSelect").value;
    if(!roomId) throw Error("اختر غرفة متاحة أولاً");

    localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:true});
    $("localVideo").srcObject=localStream;

    socket.off("قائمة_المشاركين");
    socket.off("عضو_دخل_الاتصال");
    socket.off("عضو_خرج_من_الاتصال");
    socket.off("إشارة_اتصال");

    socket.on("قائمة_المشاركين",async list=>{
      for(const p of list){
        if(peers.has(p.socketId)) continue;
        const pc=makePeer(p.socketId);
        const offer=await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("إشارة_اتصال",{
          to:p.socketId,
          signal:{description:pc.localDescription}
        });
      }
    });

    socket.on("عضو_دخل_الاتصال",()=>{
      $("callStatus").textContent="انضم مشارك جديد إلى الغرفة.";
    });

    socket.on("عضو_خرج_من_الاتصال",p=>{
      const pc=peers.get(p.socketId);
      if(pc) pc.close();
      peers.delete(p.socketId);
      const video=$("video-"+p.socketId);
      if(video) video.remove();
    });

    socket.on("إشارة_اتصال",async p=>{
      let pc=peers.get(p.from);
      if(!pc) pc=makePeer(p.from);
      try {
        if(p.signal.description){
          await pc.setRemoteDescription(p.signal.description);
          if(p.signal.description.type==="offer"){
            const answer=await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit("إشارة_اتصال",{
              to:p.from,
              signal:{description:pc.localDescription}
            });
          }
        } else if(p.signal.candidate){
          await pc.addIceCandidate(p.signal.candidate);
        }
      } catch(e) {
        console.error("خطأ في إشارة الاتصال:",e);
      }
    });

    socket.emit("دخول_غرفة_اتصال",roomId);
    $("callStatus").textContent="جارٍ الانضمام إلى الغرفة...";
  } catch(e) {
    leaveCall();
    $("callStatus").textContent="تعذر بدء الاتصال: "+e.message;
  }
}

function toggleMic(){if(!localStream)return;micOn=!micOn;localStream.getAudioTracks().forEach(t=>t.enabled=micOn)}
function toggleCamera(){if(!localStream)return;cameraOn=!cameraOn;localStream.getVideoTracks().forEach(t=>t.enabled=cameraOn)}
function leaveCall(){
  if(socket) socket.emit("مغادرة_غرفة_اتصال");
  for(const pc of peers.values()) pc.close();
  peers.clear();
  if(localStream){
    localStream.getTracks().forEach(track=>track.stop());
    localStream=null;
  }
  $("localVideo").srcObject=null;
  document.querySelectorAll("#videos video:not(#localVideo)").forEach(v=>v.remove());
  micOn=true;
  cameraOn=true;
  $("callStatus").textContent="غادرت الاتصال.";
}
checkSession();
