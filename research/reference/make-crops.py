from PIL import Image
root=r"C:\Users\Blufuf\Documents\deepseek-harness\default-workspace\roaddeck\research\reference"
g=Image.open(root+r"\game-firenze.png")
a=Image.open(root+r"\app-live-florence-2.png")
# game crop: area around IKEA/roundabout and west junction
g.crop((600,430,1250,850)).save(root+r"\game-firenze-crop.png")
# app crop: central area with two junctions
a.crop((60,190,900,650)).save(root+r"\app-firenze-crop.png")
print(g.size,a.size)
