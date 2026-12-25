// The optional Word endpoint uses a Mac-specific leaf certificate. Its key never leaves Application Support.
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const ssl = `[req]
distinguished_name = identity
prompt = no
x509_extensions = localhost
[identity]
CN = localhost
O = Isogrammer
[localhost]
subjectAltName = DNS:localhost, IP:127.0.0.1
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
`;
export async function identity(folder, generate, openssl = '/usr/bin/openssl') {
  const certPath = join(folder,'Isogrammer-localhost.cer');
  const keyPath = join(folder,'localhost.key');
  try {
    const cert = await readFile(certPath);
    if (Date.parse(new X509Certificate(cert).validTo) > Date.now()) return { cert, key:await readFile(keyPath) };
    if (!generate) return;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    if (!generate) return;
  }
  // No CA is installed. The user decides whether to trust this localhost certificate for SSL.
  const config = join(folder,'localhost.cnf');
  await writeFile(config,ssl,{mode:0o600});
  await exec(openssl,['req','-new','-newkey','rsa:2048','-x509','-sha256','-days','180','-nodes',
    '-config',config,'-keyout',keyPath+'.new','-out',certPath+'.new']);
  await rename(keyPath+'.new', keyPath);
  await rename(certPath+'.new', certPath);
  return identity(folder,false);
}

export async function installManifest(home) {
  const wef = join(home,'Library','Containers','com.microsoft.Word','Data','Documents','wef');
  await mkdir(wef,{recursive:true});
  const dest = join(wef,'Isogrammer.xml');
  const manifest = await readFile(new URL('../manifest.xml',import.meta.url));
  try {
    await writeFile(dest,manifest,{flag:'wx'});
  } catch (err) {
    if (err.code!=='EEXIST' || !manifest.equals(await readFile(dest))) throw err;
  }
}
