"""Create a local source candidate without copying the development workspace."""
import hashlib
from pathlib import Path
import re
from zipfile import ZipFile,ZipInfo,ZIP_DEFLATED
from release_files import ROOT,DIST,version

def collect():
    specs=['README.md','REMOTE.md','RELEASE.md','THIRD_PARTY.md','DESKTOP.md','.github/workflows/mac-package.yml',
      '.gitignore','.env.example','package.json','package-lock.json','manifest.xml','licenses/*.txt',
      'Isogrammer Desktop.cmd','Isogrammer PDF.cmd','Isogrammer Remote.cmd',
      'browser/manifest.json','browser/*.js','data/academic-corpus.json',
      'data/research-articles.json','data/research-language.json',
      'data/chemical-index.json','data/chemical-terms.json','data/chemical-patterns.json','data/chemical-dictionary.json',
      'desktop/*.cs','desktop/service.mjs','macos/*.mjs','macos/desk.js','macos/desk.html',
      'macos/desk.css','macos/Launcher.m','macos/*.h','macos/安装说明.txt','macos/网页版说明.txt',
      'public/*.css','public/*.html','public/*.js','public/assets/icon-*.png',
      'remote/*.mjs','remote/desk.html','remote/desk.css','remote/desk.js',
      'scripts/*.ps1','scripts/*.sh','scripts/*.mjs','scripts/*.py',
      'src/*.js','src/csl/*.csl','src/csl/locales-en-US.xml','test/*.test.js']
    if (ROOT/'LICENSE').is_file():specs.append('LICENSE')
    files=set()
    for spec in specs:
        matches=list(ROOT.glob(spec))
        if not matches:raise FileNotFoundError(spec)
        for path in matches:
            if path.is_symlink() or path.resolve()!=path or not path.is_file():
                raise ValueError('Expected a regular project file: '+path.name)
            files.add(path.relative_to(ROOT).as_posix())
    return sorted(files)

def check(name,data):
    if name.endswith('.png'):return
    text=data.decode('utf-8-sig')
    if name=='test/remote.test.js':
        text=text.replace('abc123-53001.usw2.devtunnels.ms','test-fixture.invalid')
    if name=='.env.example':
        for line in text.splitlines():
            if '=' not in line or line.startswith('#'):continue
            var,value=line.split('=',1)
            if value and var not in ('OPENAI_MODEL','GENERATION_LIMIT','COPYLEAKS_SANDBOX'):
                raise ValueError('Example environment contains a private setting')
    for pattern in [r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9+/]{32}',
                    r'\b(?:github_pat_|gh[pousr]_|sk-proj-)[a-zA-Z0-9_-]{24,}',
                    r'(?i)https://[a-z0-9-]{4,}-\d+\.[a-z0-9]+\.devtunnels\.ms',
                    r'(?i)[a-z]:[\\/]+Users[\\/]+[^<>$\\/\n ]+[\\/]']:
        if re.search(pattern,text):raise ValueError('Review possible sensitive data in '+name)
    if str(Path.home()).casefold() in text.casefold():
        raise ValueError('Review personal path in '+name)

def export():
    DIST.mkdir(exist_ok=True)
    prefix='Isogrammer-'+version
    source=DIST/(prefix+'-source.zip')
    files=collect()
    entries=[]
    for name in files:
        data=(ROOT/name).read_bytes()
        check(name,data)
        entries.append((name,data))
    with ZipFile(source,'w') as bundle:
        for name,data in entries:
            info=ZipInfo(prefix+'/'+name)
            info.create_system=3
            info.external_attr=(0o100755 if name.endswith('.sh') else 0o100644)<<16
            bundle.writestr(info,data,compress_type=ZIP_DEFLATED)
    with ZipFile(source) as bundle:
        if bundle.testzip():raise ValueError('Source archive is corrupted')
    checks=[]
    mac='macOS-Apple-Silicon-arm64.zip'
    if not (DIST/(prefix+'-'+mac)).is_file():mac='macOS-universal.zip'
    for name in ['Windows-x64.exe',mac,'macOS-arm64-Web.zip','source.zip']:
        path=DIST/(prefix+'-'+name)
        if not path.exists():continue
        line=hashlib.sha256(path.read_bytes()).hexdigest()+'  '+path.name+'\n'
        checks.append(line)
        path.with_name(path.name+'.sha256').write_text(line,encoding='ascii',newline='\n')
    (DIST/(prefix+'-SHA256SUMS.txt')).write_text(''.join(checks),encoding='ascii',newline='\n')
    print(len(files),'files reviewed and packaged;',len(checks),'checksums')
    if 'LICENSE' not in files:print('Local candidate only: project license has not been chosen.')

if __name__=='__main__':export()
