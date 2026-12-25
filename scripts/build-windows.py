"""Build the Windows x64 standalone launcher and verify its runtime."""
import hashlib,io,subprocess,zipfile
from pathlib import PurePosixPath
from PIL import Image
from release_files import ROOT,DIST,add_client,runtime,version

BUILD=ROOT/'.data/windows-build'
BUILD.mkdir(parents=True,exist_ok=True)
DIST.mkdir(exist_ok=True)
target=DIST/f'Isogrammer-{version}-Windows-x64.exe'
payload=BUILD/'app.zip'
icon=BUILD/'app.ico'
Image.open(ROOT/'public/assets/icon-80.png').save(icon,format='ICO',sizes=[(16,16),(32,32),(48,48),(64,64)])
name='node-v24.24.0-win-x64'
binary=runtime(BUILD/(name+'.zip'),'97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc')
with zipfile.ZipFile(payload,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as out:
    def put(path,data):
        parts=PurePosixPath(path).parts
        if (not parts or any(part.startswith('.') for part in parts) or ':' in path or '\\' in path or
            path.startswith('/') or path.lower().endswith(('.key','.env','.pfx','.pem','.cer','.log','.sqlite','.docx'))):
            raise ValueError(path)
        if path in out.NameToInfo:return
        entry=zipfile.ZipInfo(path)
        out.writestr(entry,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
    with zipfile.ZipFile(io.BytesIO(binary)) as archive:
        node=archive.read(name+'/node.exe')
        if hashlib.sha256(node).hexdigest()!='48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e':
            raise ValueError('Unexpected Node executable')
        put('runtime/node.exe',node)
        put('runtime/LICENSE',archive.read(name+'/LICENSE'))
    put('desktop/service.mjs',(ROOT/'desktop/service.mjs').read_bytes())
    add_client(put)
with zipfile.ZipFile(payload) as check:
    if check.testzip() or [n for n in check.namelist() if n.endswith('.exe')]!=['runtime/node.exe']:
        raise ValueError('Windows package verification failed')
subprocess.run(['powershell.exe','-NoProfile','-File',str(ROOT/'scripts/build-desktop.ps1'),
                '-Bundle',str(payload),'-OutputFile',str(target),'-IconFile',str(icon)],check=True)
if not target.read_bytes().startswith(b'MZ'):raise ValueError('Missing launcher')
digest=hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.exe.sha256').write_text(digest+'  '+target.name+'\n',encoding='ascii')
print(target.name,target.stat().st_size,'bytes',digest)
