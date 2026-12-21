"""Unit tests for IMSLP parsing and FastAPI endpoints (no network)."""

from fastapi.testclient import TestClient

from app.imslp import parse_search_payload, parse_work_html, split_imslp_title
from app.main import app

SAMPLE_WORK_HTML = """
<html>
<body>
  <div class="wi_body">
    <table>
      <tr><th>Work Title</th><td>Violin Concerto in D major</td></tr>
      <tr><th>Composer</th><td>Beethoven, Ludwig van</td></tr>
      <tr><th>Opus/Catalogue Number <span>Op./Cat. No.</span></th><td>Op.61</td></tr>
      <tr><th>Key</th><td>D major</td></tr>
      <tr><th>Movements/Sections <span>Mov'ts/Sec's</span></th><td>3 movements</td></tr>
      <tr><th>Year/Date of Composition <span>Y/D of Comp.</span></th><td>1806</td></tr>
      <tr><th>First Pub<span>lication</span>.</th><td>1808</td></tr>
      <tr><th>Composer Time Period <span>Comp. Period</span></th><td>Classical</td></tr>
      <tr><th>Piece Style</th><td>Classical</td></tr>
      <tr><th>Instrumentation</th><td>violin, orchestra</td></tr>
    </table>
  </div>

  <ul>
    <li><a href="#tabScore1">Full Scores ( 1 )</a></li>
    <li><a href="#tabScore2">Parts ( 3 )</a></li>
    <li><a href="#tabArrTrans">Arrangements and Transcriptions ( 1 )</a></li>
  </ul>

  <div id="tabAudio1">
    <div class="we">
      <div class="we_file_first we_audio_top" id="IMSLP514682">
        <div class="we_file_download">
          <p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/514682">Complete Performance</a></b>
          <span class="we_file_info2">#514682 - 11.25MB - 8:54</span></p>
        </div>
      </div>
    </div>
  </div>

  <div id="tabScore1">
    <h3 class="nojs">Full Scores</h3>
    <div class="we">
      <div class="we_file_first" id="IMSLP387210">
        <div class="we_file_download">
          <p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/387210">Complete Score</a></b>
          <span class="we_file_info2">#387210 - 132.44MB, 276 pp.</span></p>
        </div>
      </div>
      <table class="we_edition_info">
        <tr>
          <td>
            <table>
              <tr><th>Publisher Info.</th><td>Autograph manuscript, 1806</td></tr>
              <tr><th>Copyright</th><td>Public Domain [tag/del/mrg]</td></tr>
            </table>
          </td>
        </tr>
      </table>
    </div>
  </div>

  <div id="tabScore2">
    <h3 class="nojs">Parts</h3>
    <h5><span class="mw-headline" id="Violin_Solo">Violin Solo</span></h5>
    <div class="we">
      <div class="we_file_first" id="IMSLP519013">
        <div class="we_file_download">
          <p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/519013">Complete Part</a></b>
          <span class="we_file_info2">#519013 - 82.70MB, 34 pp.</span></p>
        </div>
      </div>
      <div class="we_file_next" id="IMSLP899745">
        <div class="we_file_download">
          <p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/899745">Complete Part</a></b>
          <span class="we_file_info2">#899745 - 45.22MB, 23 pp.</span></p>
        </div>
      </div>
      <table class="we_edition_info">
        <tr>
          <td class="we_edition_info_i">
            <table>
              <tr><th>Editor</th><td>First edition</td></tr>
              <tr><th>Pub<span>lisher</span>. Info.</th><td>Vienna: Bureau des Arts et d'Industrie, n.d.[1809]. Plate 583.</td></tr>
              <tr><th>Copyright</th><td>Public Domain [ tag / del / mrg ]</td></tr>
            </table>
          </td>
          <td><img data-src="/images/thumb/c/cd/IMSLP519013-PMLP1796.jpg/458px-IMSLP519013-PMLP1796.jpg" /></td>
        </tr>
      </table>
    </div>
    <div class="we">
      <div class="we_file_first" id="IMSLP899747">
        <div class="we_file_download">
          <p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/899747">Complete Part</a></b>
          <span class="we_file_info2">#899747 - 5.51MB, 18 pp.</span></p>
        </div>
      </div>
      <table class="we_edition_info">
        <tr>
          <td>
            <table>
              <tr><th>Editor</th><td>Charles Dancla (1817-1907)</td></tr>
              <tr><th>Publisher Info.</th><td>Mainz: B. Schott's Söhne, n.d.[1868]. Plate 19255.</td></tr>
            </table>
          </td>
          <td><img data-src="//cdn.imslp.org/images/thumb/pdfs/b1/sample.png" /></td>
        </tr>
      </table>
    </div>
  </div>

  <div id="tabArrTrans">
    <h3 class="nojs">Arrangements and Transcriptions</h3>
    <h4>Complete</h4>
    <h5>For Violin and Piano (Joachim)</h5>
    <div class="we">
      <div class="we_file_first" id="IMSLP900704">
        <div class="we_file_download">
          <p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/900704">Complete Score</a></b>
          <span class="we_file_info2">#900704 - 6.53MB, 38 pp.</span></p>
        </div>
      </div>
      <table class="we_edition_info">
        <tr>
          <td>
            <table>
              <tr><th>Editor</th><td>Joseph Joachim</td></tr>
              <tr><th>Publisher Info.</th><td>Leipzig: C.F. Peters</td></tr>
            </table>
          </td>
        </tr>
      </table>
    </div>
  </div>
</body>
</html>
"""


def test_split_imslp_title():
    assert split_imslp_title("Ballade No.1, Op.23 (Chopin, Frédéric)") == (
        "Ballade No.1, Op.23",
        "Chopin, Frédéric",
    )
    assert split_imslp_title("Nocturne (arr.) (Chopin, Frédéric)") == (
        "Nocturne (arr.)",
        "Chopin, Frédéric",
    )
    assert split_imslp_title("Untitled Work") == ("Untitled Work", None)


def test_parse_work_html_grouped_editions_and_subsections():
    details = parse_work_html(
        "Violin_Concerto_in_D_major,_Op.61_(Beethoven,_Ludwig_van)",
        SAMPLE_WORK_HTML,
    )

    meta = details.metadata
    assert meta.title == "Violin Concerto in D major"
    assert meta.composer == "Beethoven, Ludwig van"
    assert meta.opus_catalogue == "Op.61"
    assert meta.key == "D major"
    assert meta.instrumentation == "violin, orchestra"

    # Audio recording #514682 must be excluded; 4 grouped edition blocks returned.
    assert [e.edition_id for e in details.editions] == [
        "387210",
        "519013",
        "899747",
        "900704",
    ]

    full_score, first_ed, dancla, joachim = details.editions
    assert full_score.section == "Full Scores"
    assert full_score.subsection is None
    assert full_score.copyright == "Public Domain"

    # Multi-file edition #519013 + #899745 grouped into one EditionGroup
    assert first_ed.section == "Parts"
    assert first_ed.subsection == "Violin Solo"
    assert first_ed.editor == "First edition"
    assert first_ed.publisher == "Vienna: Bureau des Arts et d'Industrie, n.d.[1809]. Plate 583."
    assert first_ed.copyright == "Public Domain"
    assert first_ed.thumbnail_url == (
        "https://imslp.org/images/thumb/c/cd/IMSLP519013-PMLP1796.jpg/458px-IMSLP519013-PMLP1796.jpg"
    )
    assert [f.file_id for f in first_ed.files] == ["519013", "899745"]
    assert first_ed.files[0].pages == "34 pp."
    assert first_ed.files[1].file_size == "45.22MB"
    assert first_ed.files[0].imslp_download_url == "https://imslp.org/wiki/Special:ImagefromIndex/519013"

    # Protocol-relative CDN thumbnail URL resolved to https://
    assert dancla.thumbnail_url == "https://cdn.imslp.org/images/thumb/pdfs/b1/sample.png"
    assert dancla.subsection == "Violin Solo"

    # h4 + h5 combined cleanly
    assert joachim.section == "Arrangements and Transcriptions"
    assert joachim.subsection == "Complete · For Violin and Piano (Joachim)"


def test_parse_search_payload_skips_redirects():
    payload = {
        "query": {
            "search": [
                {
                    "title": "Ballade No.1, Op.23 (Chopin, Frédéric)",
                    "snippet": "...<span class='searchmatch'>Chopin</span> Ballade...",
                },
                {
                    "title": "Ballade No.1 (Chopin, Frederic)",
                    "snippet": "#REDIRECT [[Ballade No.1, Op.23 (Chopin, Frédéric)]]",
                },
            ]
        }
    }
    resp = parse_search_payload("Chopin Ballade", payload)
    assert len(resp.results) == 1
    assert resp.results[0].title == "Ballade No.1, Op.23"
    assert resp.results[0].composer == "Chopin, Frédéric"
    assert "<span" not in resp.results[0].snippet


def test_health_and_validation_endpoints():
    client = TestClient(app)

    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}

    assert client.get("/api/imslp/search", params={"q": "   "}).status_code == 400
    assert client.get("/api/imslp/search", params={"q": "chopin", "limit": 999}).status_code == 422
    assert client.get("/api/imslp/work", params={"page": "../etc/passwd"}).status_code == 400
    assert client.get("/api/imslp/work", params={"page": "https://evil.example/foo"}).status_code == 400
