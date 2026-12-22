"""A harmless stand-in for the World Editor's terrain windows, for test/run-ui-test.mjs.

Same Qt 6.8 widgets and the same labels as Workbench 1.9.0.42 (labels read from screenshots and the exe).
It needs PySide6; KIM_PYSIDE points at a folder that holds it, KIM_QTDLL at the Qt DLLs when they live elsewhere.
usage: mock_workbench.py <event file> <fake console.log>
"""
import os, sys, time

if os.environ.get("KIM_QTDLL"):
    os.add_dll_directory(os.environ["KIM_QTDLL"])
if os.environ.get("KIM_PYSIDE"):
    sys.path.append(os.environ["KIM_PYSIDE"])
from PySide6 import QtCore, QtWidgets
from PySide6.QtCore import Qt, QTimer
from PySide6.QtGui import QAction, QActionGroup

events, console = sys.argv[1], sys.argv[2]
BUSY = float(os.environ.get("KIM_MOCK_BUSY", "3"))


def ev(s):
    with open(events, "a", encoding="utf-8") as f:
        f.write(s + "\n")


def log(s):
    with open(console, "a", encoding="utf-8") as f:
        f.write(time.strftime("%H:%M:%S.000") + " " + s + "\n")


class SatDialog(QtWidgets.QDialog):
    def __init__(self, parent):
        super().__init__(parent)
        self.setWindowTitle("Import Satellite Map")
        v = QtWidgets.QVBoxLayout(self)
        src = QtWidgets.QGroupBox("Source")
        h = QtWidgets.QHBoxLayout(src)
        self.path = QtWidgets.QLineEdit(main.sat_path)
        self.path.setReadOnly(True)
        b = QtWidgets.QPushButton("...")
        b.clicked.connect(self.browse)
        h.addWidget(self.path)
        h.addWidget(b)
        v.addWidget(src)
        self.linear = QtWidgets.QCheckBox("In linear color space")
        v.addWidget(self.linear)
        self.roads = QtWidgets.QCheckBox("Render roads")
        self.roads.setChecked(main.sat_roads)
        v.addWidget(self.roads)
        c = QtWidgets.QComboBox()
        c.addItems(["MSAA: 1x", "MSAA: 8x"])
        v.addWidget(c)
        bb = QtWidgets.QDialogButtonBox(QtWidgets.QDialogButtonBox.Ok | QtWidgets.QDialogButtonBox.Cancel)
        bb.accepted.connect(self.accept)
        bb.rejected.connect(self.reject)
        v.addWidget(bb)

    def browse(self):
        f = main.pick("Import satellite map")
        if f:
            self.path.setText(f)


class Main(QtWidgets.QMainWindow):
    def __init__(self):
        super().__init__()
        self.set_dirty(os.environ.get("KIM_MOCK_DIRTY") == "1")
        self.save_timer = QTimer(self)
        self.save_timer.timeout.connect(self.check_save)
        self.save_timer.start(100)
        self.sat_path, self.sat_roads = os.environ.get("KIM_MOCK_SAT", "C:/old/colormap.png"), os.environ.get("KIM_MOCK_ROADS", "1") == "1"
        m = self.menuBar().addMenu("&Tools")
        self.terrain = QAction("Terrain Tool", self, checkable=True)
        self.tools = QActionGroup(self)  # exclusive, like Workbench: pressing the active tool keeps it on
        self.tools.addAction(self.terrain)
        self.terrain.triggered.connect(self.on_terrain)
        m.addAction(self.terrain)
        t = self.addToolBar("Basic Tools")
        t.addAction(self.terrain)
        tree = QtWidgets.QTreeWidget()
        tree.setHeaderLabels(["name"])
        tree.addTopLevelItems([QtWidgets.QTreeWidgetItem([f"ROAD_{i:04d}"]) for i in range(3000)])
        d = QtWidgets.QDockWidget("Hierarchy", self)
        d.setWidget(tree)
        self.addDockWidget(Qt.LeftDockWidgetArea, d)
        self.setCentralWidget(QtWidgets.QTextEdit())
        self.dock = QtWidgets.QDockWidget("Terrain Tool", self)
        self.props = QtWidgets.QDockWidget("Object Properties", self)
        self.props.setWidget(QtWidgets.QLabel("props"))
        self.addDockWidget(Qt.RightDockWidgetArea, self.props)

    def set_dirty(self, d):
        self.dirty = d
        self.setWindowTitle("World Editor - Mock/MOCK.ent" + ("*" if d else ""))

    def check_save(self):  # the test saves by making this file
        if os.path.exists(events + ".save"):
            os.remove(events + ".save")
            self.set_dirty(False)
            ev("saved")

    def on_terrain(self):
        ev("terrain tool on")
        tabs = QtWidgets.QTabWidget()
        man = QtWidgets.QWidget()
        v = QtWidgets.QVBoxLayout(man)
        for name in ["Import height map...", "Import satellite map...", "Export satellite map...", "Rebuild terrain materials"]:
            b = QtWidgets.QPushButton(name)
            b.clicked.connect(lambda _=False, n=name: self.manage(n))
            v.addWidget(b)
        tabs.addTab(man, "Manage")
        tabs.addTab(QtWidgets.QLabel("sculpt"), "Sculpt")
        paint = QtWidgets.QWidget()
        v = QtWidgets.QVBoxLayout(paint)
        self.layers = QtWidgets.QListWidget()
        self.layers.addItems(["default", "Grass_03", "ForestDeciduous_01_Base", "Crop_Field_01", "Dirt_01"])
        self.layers.setContextMenuPolicy(Qt.CustomContextMenu)
        self.layers.customContextMenuRequested.connect(self.layer_menu)
        v.addWidget(self.layers)
        e = QtWidgets.QLineEdit()
        e.setPlaceholderText("Import/export directory")
        v.addWidget(e)
        tabs.addTab(paint, "Paint")
        tabs.currentChanged.connect(lambda i: ev("tab " + tabs.tabText(i)))
        self.dock.setWidget(tabs)
        self.addDockWidget(Qt.RightDockWidgetArea, self.dock)
        self.tabifyDockWidget(self.props, self.dock)
        self.dock.show()
        self.dock.raise_()

    def pick(self, title):
        d = QtWidgets.QFileDialog(self, title)
        d.setOption(QtWidgets.QFileDialog.DontUseNativeDialog)
        d.setFileMode(QtWidgets.QFileDialog.ExistingFile)
        return d.selectedFiles()[0] if d.exec() else ""

    def busy(self, title):
        p = QtWidgets.QProgressDialog(title, "Cancel", 0, 100, self)
        p.setWindowTitle(title)
        p.setMinimumDuration(0)
        p.show()
        QtWidgets.QApplication.processEvents()
        time.sleep(BUSY)  # the real import also blocks the window thread
        p.close()

    def manage(self, name):
        ev("button " + name)
        if name != "Import satellite map...":
            return
        d = SatDialog(self)
        if not d.exec():
            ev("satellite canceled")
            return
        self.sat_path, self.sat_roads = d.path.text(), d.roads.isChecked()
        ev(f"satellite ok path={self.sat_path} roads={self.sat_roads}")
        log(f'TERRAIN      : Running a satellite map import from "{self.sat_path}"...')
        self.busy("Importing satellite map")
        log("TERRAIN      : Satellite map import finished successfully.")

    def layer_menu(self, pos):
        it = self.layers.itemAt(pos)
        cur = self.layers.currentItem()
        ev(f"menu at={it.text() if it else None} current={cur.text() if cur else None}")
        m = QtWidgets.QMenu(self)
        for name in ["Add Material(s)", "Change Layer's Material...", "Clear Surface Layer", "Fill Surface Layer (clear others)", "Remove Surface Layer", "Priority Surface Mask Import", "Priority Surface Mask Import from...", "Export Surface Mask"]:
            m.addAction(name).triggered.connect(lambda _=False, n=name: self.layer_action(n, cur.text()))
        m.exec(self.layers.mapToGlobal(pos))

    def layer_action(self, name, layer):
        ev(f"layer action {name} on {layer}")
        if name == "Priority Surface Mask Import from...":
            if self.dirty:
                QtWidgets.QMessageBox.information(self, "Terrain", "Terrain changes have to be saved first!")
                return
            f = self.pick("Import surface mask")
            if not f:
                ev("mask canceled")
                return
            ev(f"mask {layer} {f}")
            self.busy("Importing surface mask")
            self.set_dirty(True)
            log("TERRAIN      : Surface mask import finished successfully.")
            QtWidgets.QMessageBox.information(self, "Priority surface mask import", "Surface mask imported successfully!")
            ev("notice closed")


app = QtWidgets.QApplication(["mock"])
main = Main()
main.setAttribute(Qt.WA_ShowWithoutActivating)
main.resize(900, 600)
main.move(int(os.environ.get("KIM_MOCK_X", "-6000")), 100)  # off the screen: the test must not bother anyone
main.show()
if os.environ.get("KIM_MOCK_AUTH"):
    a = QtWidgets.QMessageBox(QtWidgets.QMessageBox.Question, "Script Authorization Required", "The script 'x.c:3' wants to call method 'FileIO.DeleteFile'", QtWidgets.QMessageBox.Yes | QtWidgets.QMessageBox.No, main)
    a.setAttribute(Qt.WA_ShowWithoutActivating)
    a.finished.connect(lambda r: ev(f"AUTH ANSWERED {r}"))
    a.open()
QTimer.singleShot(int(float(os.environ.get("KIM_MOCK_LIFE", "240")) * 1000), app.quit)
ev(f"ready {os.getpid()}")
app.exec()
