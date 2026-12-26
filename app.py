import io, os, re, secrets, shutil, socket, subprocess, tempfile, threading, time, webbrowser, wave, audioop
from pathlib import Path
from flask import Flask, request, abort, send_file, jsonify, render_template
from waitress import create_server
import qrcode, imageio_ffmpeg
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
LIB = Path(os.getenv("DAWNLY_LIBRARY", Path.home()/"Music"/"Dawnly"))
LIB.mkdir(exist_ok=True, parents=True)
TMP = tempfile.TemporaryDirectory(prefix="Dawnly-")
WORK = Path(TMP.name)
FF = imageio_ffmpeg.get_ffmpeg_exe()
KEY = secrets.token_urlsafe(24)
PORT = int(os.getenv("DAWNLY_PORT", 3080))
app = Flask(__name__, template_folder="web", static_folder="web")
LIMIT = 512*1024**2
app.config["MAX_CONTENT_LENGTH"] = LIMIT
links, sources = {}, {}
lock = threading.RLock()

def address():
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1",80))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"

IP=address()
def base():
    return f"http://{IP}:{PORT}"

@app.before_request
def protect():
    if request.host not in (f"{IP}:{PORT}",f"127.0.0.1:{PORT}"):
        abort(403)
    if request.method=="POST" and request.headers.get("Origin") != request.host_url.rstrip("/"):
        abort(403)
    if request.path.startswith("/api/") and request.headers.get("X-Key") != KEY:
        abort(403)

@app.after_request
def headers(r):
    r.headers["Cache-Control"]="no-store"
    r.headers["Referrer-Policy"]="strict-origin-when-cross-origin"
    r.headers["X-Frame-Options"]="DENY"
    return r

@app.get("/")
def home():
    return render_template("index.html")

def file_for(name):
    if not re.fullmatch(r"[^\\/:*?\"<>|\x00-\x1f]+\.mp3",name):
        abort(400)
    p=LIB/name
    if not p.is_file() or p.is_symlink():
        abort(404)
    return p

@app.route("/api/library",methods=["GET","POST"])
def library():
    with lock:
        if request.method=="POST":
            p=file_for(request.json["name"])
            for k in list(links):
                if links[k][0]==p:
                    del links[k]
            p.unlink()
        files=sorted(LIB.glob("*.mp3"),key=lambda p:p.stat().st_mtime,reverse=True)
        return jsonify([dict(name=p.name,size=p.stat().st_size,date=time.strftime("%Y.%m.%d",time.localtime(p.stat().st_mtime))) for p in files if p.is_file() and not p.is_symlink()])

@app.post("/api/qr")
def qr():
    name=request.json.get("name")
    if name:
        k=secrets.token_urlsafe(18)
        with lock:
            links[k]=(file_for(name),time.time()+600)
        url=base()+"/get/"+k
    else:
        url=base()+"/#"+KEY
    buf=io.BytesIO()
    qrcode.make(url).save(buf,format="PNG")
    import base64
    return jsonify(url=url,image="data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode())

@app.get("/get/<k>")
def get(k):
    p,end=links.get(k,(None,0))
    if end<time.time() or not p.is_file():
        return "전송 링크가 만료되었습니다. 보관함에서 QR을 다시 만들어 주세요.",410
    if "play" in request.args or "save" in request.args:
        return send_file(p,as_attachment="save" in request.args)
    return render_template("download.html",name=p.name)

def run(src,*args):
    cmd=[FF,"-nostdin","-loglevel","error","-y","-protocol_whitelist","file","-format_whitelist","mov,mp3,wav,flac,ogg,matroska,aac,asf,avi,amr,mpeg,mpegts,aiff,ac3","-i",str(src),"-map","0:a:0","-vn","-map_metadata","-1",*map(str,args)]
    subprocess.run(cmd,check=True,timeout=300,creationflags=subprocess.CREATE_NO_WINDOW,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

@app.errorhandler(subprocess.SubprocessError)
def failed(e):
    return "오디오를 처리하지 못했습니다. 소리가 있는 MP4, MP3, WAV 등의 파일을 확인해 주세요.",422

@app.post("/api/source")
def upload():
    k=secrets.token_hex(12)
    src=WORK/k
    wav=src.with_suffix(".wav")
    try:
        with src.open("wb") as f:
            shutil.copyfileobj(request.stream,f)
        run(src,"-t","14400","-ac","1","-ar","8000",wav)
        with wave.open(str(wav)) as w:
            length=w.getnframes()/8000
            if length>=14400 or length<0.1:
                return "0.1초 이상, 4시간 미만의 원본을 선택해 주세요.",400
            step=max(1,w.getnframes()//1500)
            peaks=[]
            while chunk:=w.readframes(step):
                peaks.append(audioop.max(chunk,2))
        with lock:
            sources[k]=(length,time.time())
        return jsonify(id=k,duration=length,peaks=peaks)
    finally:
        wav.unlink(missing_ok=True)
        if k not in sources:
            src.unlink(missing_ok=True)

@app.post("/api/render")
def render():
    d=request.json
    k=d["id"]
    with lock:
        if k not in sources:
            return "원본을 다시 선택해 주세요.",410
        length=sources[k][0]
        sources[k]=(length,time.time())
    a,b,fi,fo,vol=[float(d[x]) for x in ("a","b","fi","fo","volume")]
    if not (0<=a<b<=length+.01 and 0<=fi<=30 and 0<=fo<=30 and 0<=vol<=2):
        abort(400)
    duration=b-a
    scale=min(1,duration/(fi+fo or 1))
    filters=[]
    if d["normalize"]:
        filters.append("loudnorm=I=-16:TP=-1.5:LRA=11")
    filters.append(f"volume={vol}")
    if fi:
        filters.append(f"afade=t=in:d={fi*scale}")
    if fo:
        filters.append(f"afade=t=out:st={duration-fo*scale}:d={fo*scale}")
    out=WORK/(secrets.token_hex(10)+".mp3")
    try:
        run(WORK/k,"-af",f"atrim=start={a}:end={b},asetpts=PTS-STARTPTS,"+",".join(filters),"-ar","44100","-b:a","192k",out)
        if out.stat().st_size<1000:
            return "선택한 구간에 오디오가 없습니다.",400
        if not d["save"]:
            return send_file(io.BytesIO(out.read_bytes()),mimetype="audio/mpeg")
        name=re.sub(r'[\\/:*?"<>|\x00-\x1f]',"_",d["name"]).strip(" .")[:80] or "Dawnly"
        if re.fullmatch(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\..*)?",name):
            name="_"+name
        with lock:
            p=LIB/(name+".mp3")
            n=1
            while p.exists():
                n+=1
                p=LIB/f"{name} ({n}).mp3"
            shutil.move(out,p)
        return jsonify(name=p.name)
    finally:
        out.unlink(missing_ok=True)

def cleanup():
    while True:
        time.sleep(60)
        with lock:
            for k in list(links):
                if links[k][1]<time.time():
                    del links[k]
            for k in list(sources):
                if sources[k][1]<time.time()-7200:
                    try:
                        (WORK/k).unlink(missing_ok=True)
                        del sources[k]
                    except OSError:
                        pass

def icon():
    im=Image.new("RGB",(128,128),"#753ff2")
    draw=ImageDraw.Draw(im)
    draw.arc((28,42,100,114),180,360,"white",9)
    draw.line((12,80,116,80),"white",9)
    draw.line((40,98,88,98),"white",8)
    for x,y,u,v in [(64,14,64,28),(18,30,30,42),(110,30,98,42)]:
        draw.line((x,y,u,v),"white",8)
    return im

if __name__=="__main__":
    import pystray
    addresses=f"127.0.0.1:{PORT}" + (f" {IP}:{PORT}" if IP!="127.0.0.1" else "")
    server=create_server(app,listen=addresses,max_request_body_size=LIMIT,threads=5)
    threading.Thread(target=cleanup,daemon=True).start()
    def launch():
        webbrowser.open(f"http://127.0.0.1:{PORT}/#{KEY}")
    if os.getenv("DAWNLY_TEST"):
        Path(os.environ["DAWNLY_TEST"]).write_text(f"{IP} {KEY}")
        server.run()
    else:
        threading.Thread(target=server.run,daemon=True).start()
        launch()
        pystray.Icon("Dawnly",icon(),"Dawnly",pystray.Menu(
            pystray.MenuItem("Dawnly 열기",launch,default=True),
            pystray.MenuItem("보관함 폴더",lambda:os.startfile(LIB)),
            pystray.MenuItem("종료",lambda tray:tray.stop()))).run()
        server.close()
