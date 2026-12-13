"""Hindi and Odia script, which is what speech recognition usually writes."""
import pytest

from app.ml.model import run_system
from app.triage import engine

RED = [
    "मेरी बहन ने कल प्रसव किया, रक्तस्राव रुक नहीं रहा है", "मेरे पिता की साँस रुक गई है", "मेरी पत्नी गर्भवती है, बहुत तेज़ सिरदर्द है",
    "मेरे भाई को सांप काट लिया है, पैर सूज गया है", "मेरे भाई जवाब नहीं दे रहे", "ମୋ ପତ୍ନୀ ଗତକାଲି ପ୍ରସବ କରିଛନ୍ତି, ରକ୍ତସ୍ରାବ ବନ୍ଦ ହେଉନାହିଁ",
    "ମୋ ବାପାଙ୍କର ଶ୍ୱାସ ବନ୍ଦ ହୋଇଗଲା", "ମୋ ଭାଇ ନିଶ୍ୱାସ ନେଉନାହାନ୍ତି", "ମୋ ଭାଇକୁ ସାପ କାମୁଡ଼ିଛି, ଗୋଡ଼ ଫୁଲିଯାଇଛି", "ମୋ ପୁଅକୁ ଝଟକା ଆସୁଛି",
    "ମୋ ବାପା ହୋସରେ ନାହାନ୍ତି", "ମୋ ଭଉଣୀ ଗର୍ଭବତୀ ଅଛନ୍ତି, ସକାଳୁ ତୀବ୍ର ମୁଣ୍ଡବିନ୍ଧା ହେଉଛି", "ମୋ ବାପାଙ୍କ ଛାତିରେ ଯନ୍ତ୍ରଣା ହେଉଛି, ବହୁତ ଝାଳ ହେଉଛି",
]
NOT_RED = [
    "मेरी पत्नी गर्भवती है, सिर दर्द है", "मेरे भाई को सांप ने काटा, अभी ठीक है", "मेरे बेटे को तीन दिन से बुखार है", "वह बेहोश नहीं है",
    "ମୋ ଭାଇକୁ ସାପ କାମୁଡ଼ିଛି, ଏବେ ଭଲ ଅଛନ୍ତି", "ମୋ ପତ୍ନୀ ଗର୍ଭବତୀ ଅଛନ୍ତି, ମୁଣ୍ଡ ବିନ୍ଧୁଛି", "ମୋ ଝିଅକୁ ତିନି ଦିନ ହେଲା ଜ୍ୱର", "ଟୀକାକରଣ ବିଷୟରେ ସୂଚନା ଦରକାର",
]
# A wound that still bleeds must never be called safe.
STILL_BLEEDING = ["खून बहना बंद नहीं हो रहा", "ରକ୍ତସ୍ରାବ ବନ୍ଦ ହୋଇନାହିଁ", "ରକ୍ତ ବନ୍ଦ ହେଉନାହିଁ",
                  "naak se khoon nikal raha hai, ruk nahi raha, kya karna chahiye", "I want to know what to do, there is a lot of blood"]


@pytest.mark.parametrize("text", RED)
def test_red(text: str) -> None:
    assert run_system(text, engine, None)[0] == "RED"


@pytest.mark.parametrize("text", NOT_RED)
def test_not_red(text: str) -> None:
    assert run_system(text, engine, None)[0] != "RED"


@pytest.mark.parametrize("text", STILL_BLEEDING)
def test_still_bleeding_is_not_green(text: str) -> None:
    assert run_system(text, engine, None)[0] != "GREEN"
