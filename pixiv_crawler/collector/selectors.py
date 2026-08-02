import json
import re
from typing import Dict, Iterable, List, Set

from bs4 import BeautifulSoup
from requests.models import Response
from utils import printError, writeFailLog


def _appendUnique(tags: List[str], tag: str):
    if tag and tag not in tags:
        tags.append(tag)


def _selectTagsFromItems(tag_items: Iterable[Dict]) -> List[str]:
    tags: List[str] = []
    for tag in tag_items:
        _appendUnique(tags, tag["tag"])

        translation = tag.get("translation") or {}
        for translated_tag in translation.values():
            _appendUnique(tags, translated_tag)

    return tags


def _selectTagsFromAjax(response: Response) -> List[str]:
    body = response.json()["body"]
    return _selectTagsFromItems(body["tags"]["tags"])


def _selectTagsFromHtml(response: Response, illust_id: str) -> List[str]:
    preload_element = BeautifulSoup(
        response.text,
        "html.parser",
    ).find(id="meta-preload-data")
    printError(preload_element is None, "bad response in selectTag")

    preload = preload_element.get("content")
    printError(preload is None, "missing preload content in selectTag")

    content = json.loads(preload)
    tag_items = content["illust"][illust_id]["tags"]["tags"]
    return _selectTagsFromItems(tag_items)


def selectTag(response: Response) -> List[str]:
    """[summary]
    url: https://www.pixiv.net/artworks/xxxxxx
    collect all image tags from (artwork.html)

    Returns:
        List[str]: tags
    """
    result = re.search(r"(?:artworks|ajax/illust)/(\d+)", response.url)
    printError(result is None, "bad response in selectTag")
    illust_id = result.group(1)
    if "ajax/illust" in response.url:
        return _selectTagsFromAjax(response)

    return _selectTagsFromHtml(response, illust_id)


def selectPage(response: Response) -> Set[str]:
    """[summary]
    url: https://www.pixiv.net/ajax/illust/xxxx/pages?lang=zh
    collect all image urls from (page.json)

    Returns:
        Set[str]: urls
    """
    group = set()
    for url in response.json()["body"]:
        group.add(url["urls"]["original"])
    return group


def selectRanking(response: Response) -> Set[str]:
    """[summary]
    url: https://www.pixiv.net/ranking.php?mode=daily&date=20200801&p=1&format=json
    collect all illust_id (image_id) from (ranking.json)

    Returns:
        Set[str]: illust_id (image_id)
    """
    image_ids = [artwork["illust_id"]
                 for artwork in response.json()["contents"]]
    return set(map(str, image_ids))


def selectUser(response: Response) -> Set[str]:
    """[summary]
    url: https://www.pixiv.net/ajax/user/23945843/profile/all?lang=zh
    collect all illust_id (image_id) from (user.json)

    Returns:
        Set[str]: illust_id (image_id)
    """
    return set(response.json()["body"]["illusts"].keys())


def selectBookmark(response: Response) -> Set[str]:
    """[summary]
    url: https://www.pixiv.net/ajax/user/xxx/illusts/bookmarks?tag=&offset=0&limit=48&rest=show&lang=zh
    collect all illust_id (image_id) from (bookmark.json)

    Returns:
        Set[str]: illust_id (image_id)
    """
    # NOTE: id of disable artwork is int (not str)
    id_group: Set[str] = set()
    for artwork in response.json()["body"]["works"]:
        illust_id = artwork["id"]
        if isinstance(illust_id, str):
            id_group.add(artwork["id"])
        else:
            writeFailLog(f"disable artwork {illust_id} \n")
    return id_group


def selectKeyword(response: Response) -> Set[str]:
    """[summary]
    url: https://www.pixiv.net/ajax/search/artworks/{xxxxx}?word={xxxxx}&order=popular_d&mode=all&p=1&s_mode=s_tag_full&type=all&lang=zh"
    collect all illust_id (image_id) from (keyword.json)

    Returns:
        Set[str]: illust_id (image_id)
    """
    # NOTE: id of disable artwork is int (not str)
    id_group: Set[str] = set()
    for artwork in response.json()[
            "body"]["illustManga"]["data"]:
        id_group.add(artwork["id"])
    return id_group
