"""Package the universal macOS app, or just its Apple Silicon binaries."""
import argparse, hashlib, io, lzma, plistlib, stat, struct, sys, tarfile, zipfile
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT/'.data/mac-build'
DIST = ROOT/'dist'
from release_files import add_client, runtime as get_runtime, version
contents = 'Isogrammer-Mac/Isogrammer.app/Contents/'
app = contents+'Resources/app/'
runtime = contents+'Resources/runtime/'
# Official release checksums from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.
node = {
    'arm64': ('b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960',
              '83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37'),
    'x64':   ('9f749d88dc6e897408052afabe47634f9543b3f79a1e019324cbc8adba4c4862',
              '2e7ddcf69ddc3c213d7bf1e9d01cfa979e8b2d55473968f74c3f2f8d7de987b1')
}
def digest(data):
    return hashlib.sha256(data).hexdigest()

ARM64 = 0x100000c
X64 = 0x1000007

def launcher_slices(data):
    if struct.unpack_from('>II',data)!=(0xcafebabe,2):
        raise ValueError('Build the universal launcher with scripts/mac-native.py first')
    slices={}
    for n in range(2):
        cpu,_,offset,size,align=struct.unpack_from('>IIIII',data,8+20*n)
        if (cpu not in (X64,ARM64) or cpu in slices or align>31 or offset%(1<<align)
                or size<32 or offset<48 or offset+size>len(data)
                or struct.unpack_from('<II',data,offset)!=(0xfeedfacf,cpu)):
            raise ValueError('Malformed macOS launcher architecture')
        # Load commands and signing offsets are relative to the Mach-O slice.
        # Preserve the complete slice without rewriting any of its bytes.
        slices[cpu]=data[offset:offset+size]
    return slices

def verify_arm64(data):
    """Check the embedded SHA-256 CodeDirectory, not Developer ID or notarization."""
    magic,cpu,_,kind,count,size=struct.unpack_from('<6I',data)
    if (magic,cpu,kind)!=(0xfeedfacf,ARM64,2) or 32+size>len(data):
        raise ValueError('Expected an Apple Silicon executable')
    off=32
    signature=None
    for _ in range(count):
        command,length=struct.unpack_from('<II',data,off)
        if length<8 or off+length>32+size:
            raise ValueError('Invalid Mach-O load commands')
        if command==0x1d:  # LC_CODE_SIGNATURE
            start,span=struct.unpack_from('<II',data,off+8)
            if length!=16 or signature is not None or start<32+size or start+span>len(data):
                raise ValueError('Invalid code signature range')
            signature=data[start:start+span]
        off+=length
    if not signature or off!=32+size:
        raise ValueError('Missing Apple Silicon code signature')
    tag,total,slots=struct.unpack_from('>III',signature)
    if tag!=0xfade0cc0 or total>len(signature) or 12+8*slots>total:
        raise ValueError('Malformed signature superblob')
    for i in range(slots):
        slot,pos=struct.unpack_from('>II',signature,12+8*i)
        if slot!=0: continue  # CSSLOT_CODEDIRECTORY
        fields=struct.unpack_from('>9I4B',signature,pos)
        tag,length,_,_,hashes,_,_,pages,limit,width,algo,_,shift=fields
        if (tag!=0xfade0c02 or pos+length>total or hashes+width*pages>length
                or width!=32 or algo!=2 or limit!=start or not 0<shift<=31):
            raise ValueError('Invalid SHA-256 CodeDirectory')
        step=1<<shift
        if pages!=(limit+step-1)//step:
            raise ValueError('Invalid code page count')
        for page in range(pages):
            code=data[page*step:min(limit,(page+1)*step)]
            index=pos+hashes+page*width
            if hashlib.sha256(code).digest()!=signature[index:index+width]:
                raise ValueError('Apple Silicon code signature mismatch on page '+str(page))
        return
    raise ValueError('Missing primary CodeDirectory')

def binary(arch):
    archive, expected = node[arch]
    name = f'node-v24.24.0-darwin-{arch}'
    data = get_runtime(BUILD / (name+'.tar.xz'),archive)
    if digest(data)!=archive:
        raise ValueError('Wrong Node.js download for '+arch)
    with tarfile.open(mode='r:',fileobj=io.BytesIO(lzma.decompress(data))) as tar:
        exe = tar.extractfile(name+'/bin/node').read()
        if digest(exe)!=expected: raise ValueError('Invalid executable')
        return exe,tar.extractfile(name+'/LICENSE').read()

def info():
    return plistlib.dumps(dict(CFBundlePackageType='APPL',CFBundleIdentifier='local.isogrammer.desktop',
        CFBundleExecutable='Isogrammer',CFBundleIconFile='Isogrammer.icns',CFBundleInfoDictionaryVersion='6.0',
        CFBundleDisplayName='Isogrammer',CFBundleName='Isogrammer',CFBundleVersion=version,
        CFBundleShortVersionString=version,LSMinimumSystemVersion='13.5',NSHighResolutionCapable=True,
        NSPrincipalClass='NSApplication',LSMultipleInstancesProhibited=True,
        NSServices=[dict(NSMenuItem={'default':'Isogrammer '+label},NSMessage=message,
          NSPortName='Isogrammer',NSRequiredContext={},NSSendTypes=['public.utf8-plain-text','NSStringPboardType'])
          for message,label in [('translateSelection','中英互译'),('polishSelection','英文润色'),
            ('rewriteSelection','句子改写'),('polishDocument','全文润色'),('liveSelection','实时润色当前输入框')]]))

def icon():
    # Wrap the project's existing PNG artwork as a macOS icon family.
    from PIL import Image
    image=Image.open(ROOT/'public/assets/icon-80.png').convert('RGBA')
    out=io.BytesIO()
    image.save(out,format='ICNS')
    return out.getvalue()

def configuration(apple_silicon):
    label='Apple-Silicon-arm64' if apple_silicon else 'universal'
    package=DIST / f'Isogrammer-{version}-macOS-{label}.zip'
    archs=('arm64',) if apple_silicon else tuple(node)
    universal=(BUILD/'Isogrammer').read_bytes()
    slices=launcher_slices(universal)
    guide=(ROOT/'macos/安装说明.txt').read_bytes()
    if apple_silicon:
        guide=guide.replace('适用于 Apple 芯片及 Intel Mac。'.encode(),
                            '仅适用于搭载 Apple 芯片（M 系列）的 Mac。'.encode())
        guide=guide.replace('Intel Mac 使用 CPU，速度可能较慢。'.encode(),b'')
        verify_arm64(slices[ARM64])
    return package,archs,slices[ARM64] if apple_silicon else universal,guide

def archive_writer(bundle,root):
    paths=set()
    def put(path,data,execute=False):
        if path in paths: return
        if not path.startswith(root) or '..' in path.split('/'): raise ValueError(path)
        paths.add(path)
        z=zipfile.ZipInfo(path)
        z.create_system=3
        z.external_attr=(stat.S_IFREG | (0o755 if execute else 0o644)) << 16
        bundle.writestr(z,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
    return put

def build_console():
    """Portable local web editor with the original Node executable and no .app."""
    DIST.mkdir(exist_ok=True)
    root=f'Isogrammer-{version}-Mac-Web/'
    pkg=DIST/f'Isogrammer-{version}-macOS-arm64-Web.zip'
    exe,license=binary('arm64')
    verify_arm64(exe)
    command=root+'Isogrammer.command'
    word_command=root+'Isogrammer Word.command'
    runtime_path=root+'runtime/node'
    entry='''#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec ./runtime/node ./app/scripts/mac-console.mjs --review
'''
    with zipfile.ZipFile(pkg,'w') as bundle:
        put=archive_writer(bundle,root)
        put(command,entry.encode('utf-8'),True)
        put(word_command,entry.replace('--review','--word').encode('utf-8'),True)
        put(root+'使用说明.txt',(ROOT/'macos/网页版说明.txt').read_bytes())
        put(runtime_path,exe,True)
        put(root+'runtime/LICENSE',license)
        put(root+'app/scripts/mac-console.mjs',(ROOT/'scripts/mac-console.mjs').read_bytes())
        put(root+'app/desktop/README.txt',b'Isogrammer for macOS\n')
        add_client(put,root+'app/')
    with zipfile.ZipFile(pkg) as archive:
        if archive.testzip() or digest(archive.read(runtime_path))!=node['arm64'][1]:
            raise ValueError('Invalid web archive or Node runtime')
        for path in (command,word_command,runtime_path):
            if archive.getinfo(path).external_attr>>16 & 0o111!=0o111:
                raise ValueError('Missing executable permission for '+path)
    checksum=digest(pkg.read_bytes())
    pkg.with_suffix('.zip.sha256').write_text(checksum+'  '+pkg.name+'\n',encoding='ascii')
    print(pkg.name,pkg.stat().st_size,'bytes',checksum)

def build(apple_silicon=False):
    pkg,archs,launcher,guide=configuration(apple_silicon)
    DIST.mkdir(exist_ok=True)

    with zipfile.ZipFile(pkg,'w') as bundle:
        put=archive_writer(bundle,'Isogrammer-Mac/')
        put('Isogrammer-Mac/安装说明.txt',guide)
        put(contents+'Info.plist',info())
        put(contents+'MacOS/Isogrammer',launcher,True)
        put(contents+'Resources/Isogrammer.icns',icon())
        for arch in archs:
            exe,license=binary(arch)
            if apple_silicon: verify_arm64(exe)
            put(runtime+arch+'/node',exe,True)
            put(runtime+arch+'/LICENSE',license)
            del exe
        # The release hash includes the desktop directory. The Mac package has no Windows executable.
        put(app+'desktop/README.txt',b'Isogrammer for macOS\n')
        add_client(put,app)
    with zipfile.ZipFile(pkg) as archive:
        if archive.testzip(): raise ValueError('Corrupt macOS archive')
        names=archive.namelist()
        for path in names:
            parts=path.split('/')
            assert not any(x.startswith('.') for x in parts)
            assert not path.lower().endswith(('.key','.pem','.crt','.pfx','.cer','.sqlite','.docx','.exe','.log'))
        expected={runtime+arch+'/'+name for arch in archs for name in ('node','LICENSE')}
        if {path for path in names if path.startswith(runtime)}!=expected:
            raise ValueError('Unexpected macOS runtime files')
        for path in [runtime+arch+'/node' for arch in archs]+[contents+'MacOS/Isogrammer']:
            if archive.getinfo(path).external_attr>>16 & 0o111!=0o111:
                raise ValueError('Missing executable permission for '+path)
        if archive.read(contents+'MacOS/Isogrammer')!=launcher:
            raise ValueError('Packaged launcher does not match the selected architecture')
        assert plistlib.loads(archive.read(contents+'Info.plist'))['CFBundleVersion']==version
    if sys.platform=='darwin':
        from mac_seal import seal
        seal(pkg,archs)
    else:
        # Cross-build output is only an intermediate archive, never a release.
        pkg=pkg.replace(pkg.with_suffix('.unsealed.zip'))
        print('Local testing only. Rebuild on macOS to sign the entire app before distribution.')
    check=digest(pkg.read_bytes())
    pkg.with_suffix('.zip.sha256').write_text(check+'  '+pkg.name+'\n',encoding='ascii')
    print(pkg.name,len(names),'files',pkg.stat().st_size,'bytes',check)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    targets=parser.add_mutually_exclusive_group()
    targets.add_argument('--apple-silicon',action='store_true',
                        help='Include only the native arm64 launcher and Node.js runtime.')
    targets.add_argument('--console',action='store_true',help='Build the standalone Apple Silicon web editor.')
    args=parser.parse_args()
    if args.console: build_console()
    else: build(args.apple_silicon)
