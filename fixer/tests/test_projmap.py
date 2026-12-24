"""The map finds the right files, with only names and no libraries."""
import json

import pytest

from atlas_fixer.projmap import Map, parts, versions


@pytest.fixture
def repo(tmp_path):
    files = {
        "src/cart/totalPrice.ts": "export function totalPrice(items: Item[]) {\n  return sum(items)\n}\nexport const withTax = (x: number) => x",
        "src/cart/Cart.tsx": "export function Cart() { return null }", "src/user/login.ts": "export async function signIn(name: string) {}\nclass Session {}",
        "api/Orders.cs": "public class Orders {\n    public async Task<int> CountOrders(int id) {\n    }\n}", "app/tax.py": "class TaxRate:\n    def rate_for(self, country):\n        pass",
        "db/001.sql": "create table if not exists invoices (id int);", "docs/GUIDE.md": "# How to pay\ntext", "src/a.ts": "", "src/b.ts": "",
        "node_modules/x/totalPrice.js": "function totalPrice() {}", "dist/app.js": "function totalPrice() {}", "package-lock.json": "{}", ".git/x.py": "def y(): pass",
    }
    for k, v in files.items():
        (tmp_path / k).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / k).write_text(v)
    (tmp_path / "package.json").write_text(json.dumps({"dependencies": {"react": "^19.2.0", "evil": "git+https://x"}}))
    (tmp_path / "requirements.txt").write_text("fastapi==0.120.1\n# x\nuvicorn[standard]>=0.38\n")
    return tmp_path


def test_names_of_many_languages(repo):
    m = Map(repo)
    assert m.files["src/cart/totalPrice.ts"] == ["totalPrice", "withTax"] and m.files["src/user/login.ts"] == ["signIn", "Session"]
    assert m.files["api/Orders.cs"] == ["Orders", "CountOrders"] and m.files["app/tax.py"] == ["TaxRate", "rate_for"] and m.files["db/001.sql"] == ["invoices"] and m.files["docs/GUIDE.md"] == ["How to pay"]
    assert not any(x in f for f in m.files for x in ("node_modules", "dist", "lock", ".git"))


@pytest.mark.parametrize("task,best", [("The total price in the cart is wrong", "src/cart/totalPrice.ts"), ("Nobody can sign in, the session is lost", "src/user/login.ts"), ("count the orders again", "api/Orders.cs"),
                                       ("The tax rate for a country", "app/tax.py"), ("look at Cart.tsx", "src/cart/Cart.tsx"), ("invoices", "db/001.sql")])
def test_the_right_file_comes_first(repo, task, best):
    assert Map(repo).fit(task)[0] == best


def test_words_are_short_and_name_the_versions(repo):
    w = Map(repo).words("total price " * 50)
    assert "src/cart/totalPrice.ts: totalPrice, withTax" in w and "react 19.2.0" in w and "fastapi 0.120.1" in w and "uvicorn 0.38" in w and "evil" not in w and len(w) < 6000


def test_nothing_to_say(tmp_path):
    assert Map(tmp_path).words("x") == "" and Map(tmp_path).fit("x") == [] and versions(tmp_path) == "" and parts("a to of") == []
    assert parts("getUserIDs total_prices") == ["get", "user", "total", "price"] or "user" in parts("getUserIDs")
