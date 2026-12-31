using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;

namespace OpenGame.Editor
{
    public sealed class BridgeCopy : IPostprocessBuildWithReport
    {
        public int callbackOrder => 0;
        public void OnPostprocessBuild(BuildReport report)
        {
            if (report.summary.platform != BuildTarget.WebGL) return;
            var root = TemplateInstaller.PackageRoot;
            // Unity Web builds report the output directory, including names such as Web.v1.
            CopyBridge(Path.Combine(root, "WebGLTemplates~/OpenGame/opengame-bridge.js"), report.summary.outputPath, root);
        }
        internal static string RequiredNotice(string source, string packageRoot = null)
        {
            if (!File.Exists(source)) throw new BuildFailedException("OpenGame: the packaged shared SDK is missing. Reinstall the package after rebuilding the SDK.");
            var notice = source + ".LEGAL.txt";
            if (!File.Exists(notice) && packageRoot != null)
            {
                // Private packages retain the canonical SDK plus its notice in sdk/.
                // Only use that notice for a byte-identical renamed script.
                var canonical = Path.Combine(packageRoot, "sdk/opengame-global.js");
                if (File.Exists(canonical) && File.ReadAllBytes(source).SequenceEqual(File.ReadAllBytes(canonical)))
                    notice = canonical + ".LEGAL.txt";
            }
            if (!File.Exists(notice) || string.IsNullOrWhiteSpace(File.ReadAllText(notice)))
                throw new BuildFailedException("OpenGame: the required SDK .LEGAL.txt companion is missing or empty. Reinstall a package containing the SDK dependency notices before exporting.");
            return notice;
        }
        internal static void CopyBridge(string source, string outputDirectory, string packageRoot = null)
        {
            var notice = RequiredNotice(source, packageRoot);
            var target = Path.Combine(outputDirectory, "opengame-bridge.js");
            if (Path.GetFullPath(source) == Path.GetFullPath(target) || Path.GetFullPath(notice) == Path.GetFullPath(target + ".LEGAL.txt"))
                throw new BuildFailedException("OpenGame: choose an export directory outside the SDK source directory.");
            // Resolve and validate the mandatory pair before touching the export.
            File.Copy(notice, target + ".LEGAL.txt", true);
            File.Copy(source, target, true);
            if (packageRoot == null) return;
            CopyReceipt(packageRoot, "sdk/engine-package-build.json", target + ".engine-package-build.json");
            CopyReceipt(packageRoot, "package-receipt.json", target + ".package-receipt.json");
            CopyReceipt(packageRoot, "sdk-artifact.json", target + ".sdk-artifact.json");
        }
        private static void CopyReceipt(string root, string relativePath, string target)
        {
            var source = Path.Combine(root, relativePath);
            if (File.Exists(source)) File.Copy(source, target, true);
        }
    }
}
