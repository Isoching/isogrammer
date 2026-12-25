"""Build the universal macOS launcher. Use the system SDK on macOS or Zig for a cross-build."""
import os, platform, shutil, struct, subprocess
from pathlib import Path
root = Path(__file__).resolve().parents[1]
out = root / '.data' / 'mac-build'
out.mkdir(parents=True, exist_ok=True)
src = root / 'macos' / 'Launcher.m'
target = out / 'Isogrammer'

def stub(name, path, exports):
    # Link descriptions only. No framework binaries are distributed.
    file = out / ('lib' + name + '.tbd')
    file.write_text(f"""--- !tapi-tbd
tbd-version: 4
targets: [ x86_64-macos, arm64-macos ]
install-name: '{path}'
exports:
  - targets: [ x86_64-macos, arm64-macos ]
    symbols: [ {', '.join(repr(e) for e in exports)} ]
...
""", encoding='ascii')
def cross():
    zig = os.environ.get('ZIG') or shutil.which('zig') or str(out / 'tools' / 'ziglang' / 'zig.exe')
    stub('objc', '/usr/lib/libobjc.A.dylib',
        ['_' + s for s in ['OBJC_EHTYPE_id','_objc_empty_cache','objc_retain','objc_msgSend','objc_msgSend_stret', 'objc_msgSendSuper2','objc_autoreleasePoolPush','objc_autoreleasePoolPop',
        'objc_begin_catch','objc_end_catch','objc_exception_rethrow','objc_exception_throw','__objc_personality_v0','objc_opt_new','objc_alloc','objc_alloc_init','objc_autorelease','objc_release']])
    stub('ApplicationServices','/System/Library/Frameworks/ApplicationServices.framework/Versions/A/ApplicationServices',
        ['_'+s for s in ['AXIsProcessTrusted','AXUIElementCreateSystemWide','AXUIElementGetTypeID',
          'AXUIElementSetMessagingTimeout','AXUIElementCopyAttributeValue','AXUIElementCopyParameterizedAttributeValue',
          'AXUIElementIsAttributeSettable','AXValueGetType','AXValueGetTypeID','AXValueGetValue']])
    stub('CoreFoundation','/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation',
        ['_'+s for s in ['CFGetTypeID','CFNumberGetTypeID','CFStringGetTypeID','CFEqual','CFRelease']])
    for name, classes in [('AppKit', 'NSMenu NSMenuItem NSApplication NSAlert NSPanel NSTextField NSButton NSScreen NSPasteboard'),
                          ('Foundation', 'NSObject NSTimer NSTask NSPipe NSBundle NSArray NSString NSData NSNumber NSNotificationCenter')]:
        syms = ['_OBJC_' + k + '_$_' + c for c in classes.split() for k in ('CLASS', 'METACLASS')]
        if name == 'Foundation': syms.extend(['___CFConstantStringClassReference','_NSFileHandleDataAvailableNotification'])
        stub(name, f'/System/Library/Frameworks/{name}.framework/Versions/C/{name}', syms)
    env = dict(os.environ, ZIG_GLOBAL_CACHE_DIR=str(out / 'cache'), ZIG_LOCAL_CACHE_DIR=str(out / 'work'))
    binaries = []
    for arch in ('x86_64', 'aarch64'):
        dest = out / ('launcher-' + arch)
        subprocess.run([zig, 'cc', '-target', arch+'-macos.13.5', '-DISOGRAMMER_CROSS', '-fobjc-exceptions',
            '-Os','-s','-Wall','-Werror',str(src),'-L'+str(out),'-lAppKit','-lFoundation','-lCoreFoundation','-lApplicationServices','-lobjc','-o',str(dest)],
            check=True,env=env)
        binaries.append(dest.read_bytes())
    # Standard 16 KiB alignment for a fat Mach-O.
    body = bytearray(16384)
    struct.pack_into('>II',body,0,0xcafebabe,2)
    for n,data in enumerate(binaries):
        magic, cpu, subtype = struct.unpack_from('<III',data)
        assert magic==0xfeedfacf and cpu==[0x1000007,0x100000c][n]
        body.extend(bytes(-len(body) % 16384))
        struct.pack_into('>IIIII',body,8+20*n,cpu,subtype,len(body),len(data),14)
        body.extend(data)
    target.write_bytes(body)
if __name__ == '__main__':
    if platform.system() == 'Darwin':
        subprocess.run(['clang','-arch','arm64','-arch','x86_64','-mmacosx-version-min=13.5',
          '-Os','-framework','Cocoa','-framework','ApplicationServices',str(src),'-o',str(target)],check=True)
    else:
        cross()
    print('Built',target)
