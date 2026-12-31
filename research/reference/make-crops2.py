from PIL import Image
root=r"C:\Users\Blufuf\Documents\deepseek-harness\default-workspace\roaddeck\research\reference"
g=Image.open(root+r"\game-firenze.png")
c=g.crop((720,450,1080,700)).resize((720,500))
c.save(root+r"\game-firenze-costruzione.png")
a=Image.open(root+r"\app-live-florence-2.png")
a.crop((0,250,500,560)).resize((1000,620)).save(root+r"\app-firenze-costruzione.png")
