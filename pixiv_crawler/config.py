import datetime
import os
from pathlib import Path

from dotenv import load_dotenv


load_dotenv(Path(__file__).resolve().parents[1] / ".env")


# NOTE: MODE_CONFIG only applies to ranking crawler
MODE_CONFIG = {
    # start date
    "START_DATE": datetime.date(2022, 8, 1),
    # date range: [start, start + range - 1]
    "RANGE": 1,

    # which ranking list
    "RANKING_MODES": [
        "daily", "weekly", "monthly",
        "male", "female",
        "daily_r18", "weekly_r18",
        "male_r18", "female_r18"
    ],
    "MODE": "daily",  # choose from the above

    # illustration, manga, or both
    "CONTENT_MODES": [
        "all",  # download both illustrations & mangas
        "illust", "manga"
    ],
    "CONTENT_MODE": "all",  # choose from the above

    # download top x in each ranking
    #   suggested x be a multiple of 50
    "N_ARTWORK": 50
}

OUTPUT_CONFIG = {
    # verbose / simplified output
    "VERBOSE": False,
    "PRINT_ERROR": False
}

NETWORK_CONFIG = {
    # proxy setting
    #   you should customize your proxy setting accordingly
    #   default is for clash
    "PROXY": {"https": "127.0.0.1:1080"},

    # common request header
    "HEADER": {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.54 Safari/537.36",
    }
}

USER_CONFIG = {
    # user id
    #   access your pixiv user profile to find this
    #   e.g. https://www.pixiv.net/users/xxxx
    "USER_ID": "13919472",

    "COOKIE": os.getenv("PIXIV_COOKIE", "").strip()
}


DOWNLOAD_CONFIG = {
    # image save path
    #   NOTE: DO NOT miss "/"
    "STORE_PATH": "images/",

    # abort request / download
    #   after 10 unsuccessful attempts
    "N_TIMES": 10,

    # need tag ?
    "WITH_TAG": True,

    # waiting time (s) after failure
    "FAIL_DELAY": 1,

    # max parallel thread number
    "N_THREAD": 12,
    # waiting time (s) after thread start
    "THREAD_DELAY": 1,
}


# TAG backfill can contain tens of thousands of artworks. Keep its request
# budget separate from normal downloads so a safe backfill policy does not
# unexpectedly slow bookmark and artist tasks.
TAG_COLLECT_CONFIG = {
    # A small pool hides network latency; REQUEST_INTERVAL still serializes
    # request starts across all workers in this process.
    "N_THREAD": 2,
    # Minimum seconds between any two Pixiv TAG requests.
    "REQUEST_INTERVAL": 1.5,
    # Save a checkpoint after this many artworks.
    "BATCH_SIZE": 100,
    # Pause between full batches. A single small run does not pay this delay.
    "BATCH_DELAY": 30,
    # Retry only transient failures, using exponential backoff.
    "N_TIMES": 3,
    "FAIL_DELAY": 5,
    "MAX_BACKOFF": 300,
    # Stop the whole run after repeated rate-limit responses.
    "MAX_CONSECUTIVE_429": 3,
}


# The Electron GUI supplies a central path outside individual image folders.
# Direct library callers may leave this empty and use their tags.json directory
# as a compatibility fallback.
TAG_METADATA_CONFIG = {
    "DB_PATH": "",
}
