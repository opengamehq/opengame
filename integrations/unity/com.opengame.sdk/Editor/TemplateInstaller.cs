using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using UnityEditor;
using UnityEditor.PackageManager;
using UnityEngine;

namespace OpenGame.Editor
{
    public static class TemplateInstaller
    {
        // Qualified because Unity 6.3 has a UnityEditor.PackageInfo too, and the bare name
        // is an ambiguous reference that stops the whole package compiling (found compiling
        // it in 6000.3.27f1, 24 Oct 2026; Cinderhold had patched its vendored copy the same way).
        internal static string PackageRoot => UnityEditor.PackageManager.PackageInfo.FindForAssembly(typeof(TemplateInstaller).Assembly).resolvedPath;

        // Install used to copy over the project's template every time, so a creator's own
        // change to index.html was lost on the next install, and a build script that installs
        // before each build had to patch the file again afterwards (Cinderhold, 24 Oct 2026).
        // Now the installed page carries a hash of itself, and Install replaces it only while
        // it still matches that hash, or matches a template an earlier package installed
        // before the hash existed. Anything else is somebody's edit and is kept. The bridge
        // is always refreshed, because it is the SDK and has to match the package.
        const string StampPrefix = "<!-- opengame-template sha256:";
        const string StampSuffix = " -->";
        // index.html as package 0.1.0 shipped it, with line endings as \n. Those installs
        // have no stamp, and an unchanged one is safe to upgrade. 0.2.0 is the first to stamp.
        static readonly string[] UnstampedReleases = { "3ec426987b78b37c636c4a62649f7a7355b34fca17904662c5e85502cdf4fe61" };

        [MenuItem("Tools/OpenGame/Install Web template")]
        public static void Install() => Install(false);

        [MenuItem("Tools/OpenGame/Replace Web template, discarding local changes")]
        public static void Replace() => Install(true);

        public static void Install(bool replaceLocalChanges)
        {
            var source = Path.Combine(PackageRoot, "WebGLTemplates~/OpenGame");
            var destination = Path.Combine(Application.dataPath, "WebGLTemplates/OpenGame");
            BridgeCopy.RequiredNotice(Path.Combine(source, "opengame-bridge.js"), PackageRoot);
            Directory.CreateDirectory(destination);
            var kept = false;
            foreach (var path in Directory.GetFiles(source))
            {
                if (path.EndsWith(".meta")) continue;
                var target = Path.Combine(destination, Path.GetFileName(path));
                if (Path.GetExtension(path) != ".html") { File.Copy(path, target, true); continue; }
                var current = File.Exists(target) ? File.ReadAllText(target) : null;
                var fresh = File.ReadAllText(path);
                // A hand copy of the current page is not an edit, stamped or not.
                if (current != null && !replaceLocalChanges && IsEdited(current) && Normalise(current) != Normalise(fresh))
                {
                    kept = true;
                    Debug.LogWarning($"OpenGame kept your edited {Path.GetFileName(target)} in Assets/WebGLTemplates/OpenGame. " +
                        "Compare it with the package's copy, or choose Tools > OpenGame > Replace Web template, discarding local changes, to take the package's.");
                    continue;
                }
                File.WriteAllText(target, Stamp(fresh));
            }
            BridgeCopy.CopyBridge(Path.Combine(source, "opengame-bridge.js"), destination, PackageRoot);
            AssetDatabase.Refresh();
            PlayerSettings.WebGL.template = "PROJECT:OpenGame";
            Debug.Log(kept ? "Updated the OpenGame bridge and kept your edited Web template. Review Web Player settings before building."
                : "Installed OpenGame Web template. Review Web Player settings before building.");
        }

        internal static string Stamp(string page)
        {
            page = Normalise(page);
            if (!page.EndsWith("\n")) page += "\n";
            return page + StampPrefix + Hash(page) + StampSuffix + "\n";
        }

        /// True when the page is not what an install wrote: its stamp no longer matches its
        /// body, or it has no stamp and is not a template a package shipped.
        internal static bool IsEdited(string page)
        {
            page = Normalise(page);
            var at = page.LastIndexOf(StampPrefix, StringComparison.Ordinal);
            if (at < 0) return !UnstampedReleases.Contains(Hash(page));
            var end = page.IndexOf(StampSuffix, at, StringComparison.Ordinal);
            if (end < 0 || page.Substring(end + StampSuffix.Length).Trim().Length > 0) return true;
            var recorded = page.Substring(at + StampPrefix.Length, end - at - StampPrefix.Length);
            return Hash(page.Substring(0, at)) != recorded;
        }

        static string Normalise(string text) => text.Replace("\r\n", "\n");

        static string Hash(string text)
        {
            using var sha = SHA256.Create();
            return string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(text)).Select(b => b.ToString("x2")));
        }
    }
}
