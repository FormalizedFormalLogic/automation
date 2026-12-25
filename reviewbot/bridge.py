"""Connect standard input and output to the Lean tools, which listen on a socket in another sandbox."""

import os
import socket
import sys
import threading

connection = socket.socket(socket.AF_UNIX)
connection.connect("/socket/lean")


def send() -> None:
    while data := os.read(sys.stdin.fileno(), 65536):
        connection.sendall(data)
    connection.shutdown(socket.SHUT_WR)


threading.Thread(target=send, daemon=True).start()
while data := connection.recv(65536):
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()
