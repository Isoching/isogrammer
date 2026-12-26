"""Build a complete ad-hoc code signature for a macOS test bundle."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

def check(*args):
    subprocess.run(args,check=True)

def seal(package,archs):
    with TemporaryDirectory(dir=package.parent) as tmp:
        base=Path(tmp)
        staged=base/'stage'
        name='Isogrammer-Mac'
        bundle=Path(name)/'Isogrammer.app'
        app=staged/bundle
        check('/usr/bin/ditto','-x','-k',package,staged)
        # The upstream Node binary already has a signature. Do not replace it.
        for arch in archs:
            node=app/'Contents/Resources/runtime'/arch/'node'
            check('/usr/bin/codesign','--verify','--strict','--verbose=2',node)
        # The linker's standalone signature does not bind Info.plist or resources.
        # Sign the outer bundle last, then test the actual distributed archive.
        check('/usr/bin/codesign','--force','--sign','-','--timestamp=none',app)
        check('/usr/bin/codesign','--verify','--deep','--strict','--verbose=2',app)
        output=base/'signed.zip'
        check('/usr/bin/ditto','-c','-k','--norsrc','--keepParent',staged/name,output)
        with ZipFile(output) as z:
            if z.testzip() or (bundle/'Contents/_CodeSignature/CodeResources').as_posix() not in z.namelist():
                raise ValueError('Missing resource seal or invalid ZIP')
        unpacked=base/'unpacked'
        check('/usr/bin/ditto','-x','-k',output,unpacked)
        check('/usr/bin/codesign','--verify','--deep','--strict','--verbose=2',unpacked/bundle)
        os.replace(output,package)
