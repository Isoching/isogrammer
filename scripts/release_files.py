"""Only application data needed at runtime goes into the client."""
from pathlib import Path
import hashlib, json, re, urllib.request
ROOT=Path(__file__).resolve().parents[1]
DIST=ROOT/'dist'
version=json.loads((ROOT/'package.json').read_text(encoding='utf8'))['version']
if not re.fullmatch(r'\d+\.\d+\.\d+',version): raise ValueError('Unexpected version')

def runtime(file,expected):
    if not file.exists():
        print('Downloading official runtime',file.name,flush=True)
        with urllib.request.urlopen('https://nodejs.org/dist/v24.24.0/'+file.name,timeout=150) as response:
            data=response.read()
        if hashlib.sha256(data).hexdigest()!=expected: raise ValueError('Invalid runtime download')
        file.parent.mkdir(parents=True,exist_ok=True)
        file.write_bytes(data)
    data=file.read_bytes()
    if hashlib.sha256(data).hexdigest()!=expected: raise ValueError('Invalid Node archive '+file.name)
    return data

def add_client(put,app=''):
    def include(pattern):
        files=sorted(p for p in ROOT.glob(pattern) if p.is_file())
        if not files: raise FileNotFoundError(pattern)
        for file in files:
            relative=file.relative_to(ROOT).as_posix()
            if any(k.startswith('.') for k in relative.split('/')): raise ValueError(relative)
            put(app+relative,file.read_bytes())
    include('THIRD_PARTY.md')
    if (ROOT/'LICENSE').is_file():include('LICENSE')
    include('licenses/*.txt')
    package=json.loads((ROOT/'package.json').read_text(encoding='utf8'))
    package['version']=version
    put(app+'package.json',json.dumps(package,ensure_ascii=False,indent=2).encode())
    for pattern in ['manifest.xml','macos/*.mjs','macos/desk.js','macos/desk.css','macos/desk.html','src/*.js','src/csl/*.xml','src/csl/*.csl',
                    'public/*.js','public/*.html','public/*.css','public/assets/icon-*.png','browser/manifest.json','browser/*.js',
                    'data/research-language.json','data/academic-corpus.json','data/research-articles.json',
                    'data/chemical-index.json','data/chemical-terms.json','data/chemical-patterns.json','data/chemical-dictionary.json']:
        include(pattern)
    deps={'nspell':['lib/**/*.js'],'is-buffer':['index.js'],'dictionary-en':['index.js','*.dic','*.aff'],
          'dictionary-en-gb':['index.js','*.dic','*.aff'],'citeproc':['citeproc_commonjs.js'],
          'pdfjs-dist':['build/pdf.min.mjs','build/pdf.worker.min.mjs','cmaps/*','standard_fonts/*','iccs/*','wasm/*'],
          'tesseract.js':['dist/tesseract.min.js','dist/worker.min.js','dist/*.LICENSE.txt'],
          'tesseract.js-core':['tesseract-core-lstm.wasm.js'],
          '@tesseract.js-data/eng':['4.0.0_best_int/eng.traineddata.gz'],
          '@tesseract.js-data/chi_sim':['4.0.0_best_int/chi_sim.traineddata.gz']}
    lock=json.loads((ROOT/'package-lock.json').read_text(encoding='utf8'))['packages']
    for dep,patterns in deps.items():
        base='node_modules/'+dep
        if json.loads((ROOT/base/'package.json').read_text(encoding='utf8'))['version']!=lock[base]['version']:
            raise ValueError('Install dependencies from the lockfile first')
        for pattern in ['package.json']+patterns:include(base+'/'+pattern)
        for f in (ROOT/base).iterdir():
            if f.is_file() and f.name.lower().startswith(('license','copying','readme','notice')):include(base+'/'+f.name)
