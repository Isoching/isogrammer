using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Win32;

namespace Isogrammer {
    internal static class WordSetup {
        static readonly string Profile=Path.Combine(Portable.Base,"Profile");
        internal static void Prepare(string root) {
            Directory.CreateDirectory(root);
            string cert=Path.Combine(root,"Isogrammer-localhost.cer");
            string key=Path.Combine(root,"localhost.key");
            if(File.Exists(cert)&&File.Exists(key)) {
                using(var old=new X509Certificate2(cert))if(old.NotAfter>DateTime.Now.AddDays(1))return;
            }
            var policy=new CngKeyCreationParameters { ExportPolicy=CngExportPolicies.AllowPlaintextExport|CngExportPolicies.AllowExport };
            using(var raw=CngKey.Create(CngAlgorithm.ECDsaP256,null,policy))
            using(var signing=new ECDsaCng(raw)){
                var req=new CertificateRequest("CN=localhost, O=Isogrammer",signing,HashAlgorithmName.SHA256);
                var alt=new SubjectAlternativeNameBuilder();
                alt.AddDnsName("localhost");alt.AddIpAddress(IPAddress.Loopback);
                req.CertificateExtensions.Add(alt.Build());
                req.CertificateExtensions.Add(new X509BasicConstraintsExtension(false,false,0,true));
                req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature,true));
                req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection{new Oid("1.3.6.1.5.5.7.3.1")},false));
                var now=DateTimeOffset.UtcNow;
                using(var leaf=req.CreateSelfSigned(now.AddMinutes(-5),now.AddDays(180))) {
                    var priv=Convert.ToBase64String(raw.Export(CngKeyBlobFormat.Pkcs8PrivateBlob),Base64FormattingOptions.InsertLineBreaks);
                    File.WriteAllText(key,"-----BEGIN PRIVATE KEY-----\r\n"+priv+"\r\n-----END PRIVATE KEY-----\r\n",Encoding.ASCII);
                    File.WriteAllBytes(cert,leaf.Export(X509ContentType.Cert));
                }
            }
        }
        internal static int Run(string command) {
            if(command=="--extension") {
                Process.Start(new ProcessStartInfo(Path.Combine(Portable.Files(),"browser")){UseShellExecute=true});
                return 0;
            }
            if(command=="--prepare-word"){Prepare(Profile);return 0;}
            if(command!="--register-word")return 1;
            string file=Path.Combine(Profile,"Isogrammer-localhost.cer");
            using(var leaf=new X509Certificate2(file))
            using(var sha=SHA256.Create()){
                var fingerprint=BitConverter.ToString(sha.ComputeHash(leaf.RawData)).Replace("-",":");
                if(MessageBox.Show("是否为当前用户注册 Isogrammer Word 加载项并打开本机证书？\n程序不会自动更改证书信任。\n\nlocalhost · Isogrammer\nSHA-256\n"+fingerprint,
                    "Isogrammer · Word",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return 1;
                string manifest=Path.Combine(Portable.Files(),"manifest.xml");
                using(var office=Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Office\16.0\WEF\Developer")){
                    office.SetValue("d6bab5bc-fc8c-475d-b2ba-c05bf196fa69",manifest);
                }
                Process.Start(new ProcessStartInfo(file){UseShellExecute=true});
            }
            return 0;
        }
    }
}
