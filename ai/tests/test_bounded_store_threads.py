import sys
import threading

from atlas_ai.service.app import _BoundedStore


def test_concurrent_saves_never_raise_and_stay_bounded():
    store = _BoundedStore(max_keys=5)
    errors: list[BaseException] = []
    old = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)

    def work(n: int) -> None:
        try:
            for i in range(3000):
                store.save(f"k{n}-{i}", {"i": i})
                store.load(f"k{n}-{i}")
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=work, args=(n,)) for n in range(8)]
    try:
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    finally:
        sys.setswitchinterval(old)
    assert errors == []
    assert len(store._d) <= 5
