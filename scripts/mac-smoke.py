"""CI smoke test for the final macOS archive, on a clean Apple Silicon runner."""
from pathlib import Path
import hashlib,json,os,platform,subprocess,time,urllib.request
from tempfile import TemporaryDirectory
from release_files import ROOT,DIST,version

if platform.system()!='Darwin' or platform.machine()!='arm64' or os.getenv('GITHUB_ACTIONS')!='true':
    raise SystemExit('Use the isolated macOS arm64 CI runner.')
archive=DIST/f'Isogrammer-{version}-macOS-Apple-Silicon-arm64.zip'
origin='http://127.0.0.1:32167'
def api(tool,data=None):
    request=urllib.request.Request(origin+'/api/'+tool,
        data=json.dumps(data).encode() if data else None,
        headers={'X-Isogrammer':'1','Origin':origin,'Content-Type':'application/json'})
    with urllib.request.urlopen(request,timeout=5) as response:
        return json.load(response)

with TemporaryDirectory() as tmp:
    subprocess.run(['ditto','-x','-k',archive,tmp],check=True)
    app=Path(tmp)/'Isogrammer-Mac/Isogrammer.app'
    subprocess.run(['codesign','--verify','--deep','--strict','--verbose=2',app],check=True)
    subprocess.run(['codesign','--display','--verbose=3',app],check=True)
    launcher=app/'Contents/MacOS/Isogrammer'
    node=app/'Contents/Resources/runtime/arm64/node'
    for exe in [launcher,node]:
        assert os.access(exe,os.X_OK)
        assert subprocess.check_output(['lipo','-archs',exe],text=True).strip()=='arm64'
    subprocess.run([node,'--version'],check=True)
    worker=subprocess.Popen([launcher])
    try:
        for attempt in range(40):
            if worker.poll() is not None:
                raise RuntimeError('Native launcher stopped unexpectedly')
            try:
                status=api('mac/status')
                break
            except (OSError,TimeoutError):
                time.sleep(0.5)
        else: raise RuntimeError('Local service did not start')
        assert status['version']==version and status['platform']=='mac'
        assert api('desktop',{'action':'translate','text':'adsorption'})['result']=='吸附'
        assert api('desktop',{'action':'polish','live':True,'text':'We was ready.'})['result']=='We were ready.'
        with urllib.request.urlopen(origin+'/manuscript.html',timeout=5) as page:
            assert '化学与化工 · 审稿模式' in page.read().decode()
        with urllib.request.urlopen(origin+'/index.html',timeout=5) as page:
            pane=page.read().decode()
            assert version in pane and 'word-apply' in pane and 'word-undo' in pane
            assert 'chem-compare' in pane and 'trial-restore' in pane
        with urllib.request.urlopen(origin+'/',timeout=5) as page:
            desk=page.read().decode()
            assert 'trial-run' in desk and 'trial-undo' in desk
        assert 'adapter' in status['trial']['missing']
        try:
            api('chem-compare',{'text':'We examined the film.'})
            raise AssertionError('A clean installation cannot have the optional trial')
        except urllib.error.HTTPError as exc:
            assert exc.code==503 and '试用权重' in json.load(exc)['error']
        print('Compared entry points and verified fail-closed operation without private trial weights')
        with urllib.request.urlopen(origin+'/referee.js',timeout=5) as page:
            assert 'refereeNotes' in page.read().decode()
        print('Verified native launcher, local Node service, dictionary, live grammar and manuscript page')
    finally:
        if worker.poll() is None:
            worker.terminate()
            worker.wait(timeout=10)
    subprocess.run(['codesign','--verify','--deep','--strict','--verbose=2',app],check=True)
    # A change to a bundled page must be detected even if the executable is intact.
    page=app/'Contents/Resources/app/macos/desk.html'
    page.write_bytes(page.read_bytes()+b' ')
    if subprocess.run(['codesign','--verify','--strict',app],capture_output=True).returncode==0:
        raise RuntimeError('The resource seal did not protect the bundled page')
    print('Resource modification rejected as expected')
print('Final archive SHA-256',hashlib.sha256(archive.read_bytes()).hexdigest())

web=DIST/f'Isogrammer-{version}-macOS-arm64-Web.zip'
with TemporaryDirectory() as tmp:
    subprocess.run(['ditto','-x','-k',web,tmp],check=True)
    base=Path(tmp)/f'Isogrammer-{version}-Mac-Web'
    node=base/'runtime/node'
    subprocess.run(['codesign','--verify','--strict',node],check=True)
    for command,path,marker in [('Isogrammer.command','/manuscript.html','试用示例'),
                                ('Isogrammer Word.command','/','word-setup')]:
        worker=subprocess.Popen([base/command],cwd=tmp,stdout=subprocess.PIPE,text=True)
        try:
            # The launcher reports its own loopback port, including when 32167 is busy.
            url=worker.stdout.readline().strip().split()[-1]
            assert url.startswith('http://127.0.0.1:') and url.endswith('/')
            origin=url.rstrip('/')
            assert api('mac/status')['version']==version
            with urllib.request.urlopen(origin+path,timeout=5) as page:
                assert marker in page.read().decode()
            print('Verified Apple Silicon web launcher',command)
        finally:
            if worker.poll() is None:
                worker.terminate()
                worker.wait(timeout=10)
print('Web archive SHA-256',hashlib.sha256(web.read_bytes()).hexdigest())
