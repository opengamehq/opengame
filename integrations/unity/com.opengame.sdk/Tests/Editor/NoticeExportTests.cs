using System;
using System.IO;
using NUnit.Framework;
using OpenGame.Editor;
using UnityEditor.Build;

namespace OpenGame.Tests
{
    public sealed class NoticeExportTests
    {
        private string root;
        private string source;
        private string output;
        private static readonly byte[] Notice = System.Text.Encoding.UTF8.GetBytes("Copyright © upstream\r\nExact notice\r\n");
        [SetUp] public void Setup()
        {
            root = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString());
            Directory.CreateDirectory(root);
            source = Path.Combine(root, "opengame-bridge.js");
            output = Path.Combine(root, "Web.v1");
            Directory.CreateDirectory(output);
            File.WriteAllText(source, "shared SDK fixture");
        }
        [TearDown] public void Cleanup() => Directory.Delete(root, true);

        [Test] public void ExportRetainsExactNoticeAndAvailableReceipts()
        {
            File.WriteAllBytes(source + ".LEGAL.txt", Notice);
            Directory.CreateDirectory(Path.Combine(root, "sdk"));
            File.WriteAllText(Path.Combine(root, "sdk/engine-package-build.json"), "{\"sdk\":true}\r\n");
            File.WriteAllText(Path.Combine(root, "package-receipt.json"), "{\"package\":true}\n");
            File.WriteAllText(Path.Combine(root, "sdk-artifact.json"), "{\"artifact\":true}\n");
            BridgeCopy.CopyBridge(source, output, root);
            var exported = Path.Combine(output, "opengame-bridge.js");
            CollectionAssert.AreEqual(Notice, File.ReadAllBytes(exported + ".LEGAL.txt"));
            CollectionAssert.AreEqual(File.ReadAllBytes(source), File.ReadAllBytes(exported));
            CollectionAssert.AreEqual(File.ReadAllBytes(Path.Combine(root, "sdk/engine-package-build.json")), File.ReadAllBytes(exported + ".engine-package-build.json"));
            CollectionAssert.AreEqual(File.ReadAllBytes(Path.Combine(root, "package-receipt.json")), File.ReadAllBytes(exported + ".package-receipt.json"));
            CollectionAssert.AreEqual(File.ReadAllBytes(Path.Combine(root, "sdk-artifact.json")), File.ReadAllBytes(exported + ".sdk-artifact.json"));
            CollectionAssert.AreEqual(Notice, File.ReadAllBytes(source + ".LEGAL.txt"));
        }
        [TestCase(null)]
        [TestCase("")]
        [TestCase(" \r\n\t")]
        public void MissingOrEmptyNoticeFailsBeforeExport(string contents)
        {
            if (contents != null) File.WriteAllText(source + ".LEGAL.txt", contents);
            Assert.Throws<BuildFailedException>(() => BridgeCopy.CopyBridge(source, output, root));
            Assert.That(Directory.GetFiles(output), Is.Empty);
        }
        [Test] public void PrivatePackageNoticeRequiresMatchingCanonicalScript()
        {
            Directory.CreateDirectory(Path.Combine(root, "sdk"));
            var canonical = Path.Combine(root, "sdk/opengame-global.js");
            File.Copy(source, canonical);
            File.WriteAllBytes(canonical + ".LEGAL.txt", Notice);
            BridgeCopy.CopyBridge(source, output, root);
            CollectionAssert.AreEqual(Notice, File.ReadAllBytes(Path.Combine(output, "opengame-bridge.js.LEGAL.txt")));
            File.WriteAllText(canonical, "a different SDK");
            Assert.Throws<BuildFailedException>(() => BridgeCopy.RequiredNotice(source, root));
        }
        [Test] public void ExportInSourceDirectoryCannotOverwriteOriginals()
        {
            File.WriteAllBytes(source + ".LEGAL.txt", Notice);
            Assert.Throws<BuildFailedException>(() => BridgeCopy.CopyBridge(source, root, root));
            CollectionAssert.AreEqual(Notice, File.ReadAllBytes(source + ".LEGAL.txt"));
            Assert.That(File.ReadAllText(source), Is.EqualTo("shared SDK fixture"));
        }
    }
}
