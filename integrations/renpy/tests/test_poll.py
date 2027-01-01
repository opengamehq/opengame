"""Native polling boundary only; the JS helper tests own request ownership."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("opengame_test", Path(__file__).parents[1] / "opengame.py")
opengame = importlib.util.module_from_spec(spec)
spec.loader.exec_module(opengame)


class PollTests(unittest.TestCase):
    def client(self, messages):
        client = object.__new__(opengame.Bridge)
        client.closed = False
        calls = []
        def call(name, *args):
            if client.closed:
                raise RuntimeError("OpenGame bridge is closed")
            calls.append((name, *args))
            return messages if name == "poll" else None
        client._call = call
        return client, calls

    def test_poll_returns_the_queued_batch_unchanged(self):
        messages = [{"kind": "event", "id": 0, "name": "pause", "json": "true"},
                    {"kind": "result", "id": 2, "name": "init", "json": '{"ok":true}'}]
        client, calls = self.client(messages)
        self.assertEqual(client.poll(), messages)
        self.assertEqual(calls, [("poll",)])

    def test_closed_bridge_refuses_to_poll(self):
        client, calls = self.client([])
        client.close()
        with self.assertRaises(RuntimeError):
            client.poll()
        self.assertEqual(calls, [("close",)])


if __name__ == "__main__":
    unittest.main()
